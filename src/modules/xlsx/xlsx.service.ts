import { Database, InjectDatabase } from "@database";
import { Injectable } from "@nestjs/common";
import { Kysely } from "kysely";
import {
    XlsxColumnPreview,
    XlsxColumnStatus,
    XlsxFoodPreview,
    XlsxFoodStatus,
    XlsxImportResult,
    XlsxIssue,
    XlsxIssueType,
    XlsxMeasurementPreview,
    XlsxPreview,
    XlsxReferencePreview,
} from "./entities";
import {
    CompositionColumn,
    normalizeUnit,
    parseNumber,
    RawComposition,
    RawFoodRow,
    RawReference,
    readBdcaWorkbook,
    unitFactor,
} from "./xlsx-workbook";

const LIMITS = {
    foodName: 255,
    commonName: 255,
    scientificName: 64,
    observation: 200,
    others: 1000,
} as const;

/** measurement.average y measurement.deviation son decimal(10, 5). */
const MAX_MEASUREMENT = 99999.99999;

@Injectable()
export class XlsxService {
    public constructor(@InjectDatabase() private readonly db: Database) {
    }

    public async preview(file: Buffer): Promise<XlsxPreview> {
        const { preview } = await this.plan(file);
        return preview;
    }

    public async import(file: Buffer, updateExisting: boolean): Promise<XlsxImportResult> {
        const { preview, foods } = await this.plan(file);

        const toCreate = foods.filter(food => food.preview.status === XlsxFoodStatus.NEW);
        const existing = foods.filter(food => food.preview.status === XlsxFoodStatus.EXISTING);
        const toUpdate = updateExisting ? existing : [];
        const toSave = [...toCreate, ...toUpdate];

        const usedReferenceCodes = new Set(toSave.flatMap(food => food.preview.referenceCode ?? []));
        const newReferences = preview.references.filter(ref => ref.isNew && usedReferenceCodes.has(ref.code));
        const newScientificNames = new Map<string, string>();

        for (const food of toSave) {
            if (food.newScientificName) {
                newScientificNames.set(searchKey(food.newScientificName), food.newScientificName);
            }
        }

        let measurements = 0;

        await this.db.transaction().execute(async (tsx) => {
            if (newReferences.length > 0) {
                await tsx
                    .insertInto("reference")
                    .values(newReferences.map(ref => ({
                        code: ref.code,
                        text: ref.text,
                    })))
                    .execute();
            }

            const scientificNameIds = new Map<string, number>();

            if (newScientificNames.size > 0) {
                const names = [...newScientificNames.values()];

                await tsx
                    .insertInto("scientific_name")
                    .values(names.map(name => ({ name })))
                    .execute();

                const inserted = await tsx
                    .selectFrom("scientific_name")
                    .select(["id", "name"])
                    .where("name", "in", names)
                    .execute();

                for (const { id, name } of inserted) {
                    scientificNameIds.set(searchKey(name), id);
                }
            }

            const scientificNameId = (food: PlannedFood): number | undefined => food.scientificNameId
                ?? (food.newScientificName ? scientificNameIds.get(searchKey(food.newScientificName)) : undefined);

            for (const food of toCreate) {
                const { preview: data } = food;

                await tsx
                    .insertInto("food")
                    .values({
                        code: data.code,
                        food_name: data.foodName,
                        common_name: data.commonName,
                        group_id: food.groupId!,
                        scientific_name_id: scientificNameId(food),
                        observation: data.observation,
                        others: data.others,
                        portion_quantity: data.portionQuantity,
                    })
                    .execute();

                const { id: foodId } = await tsx
                    .selectFrom("food")
                    .select("id")
                    .where("code", "=", data.code)
                    .executeTakeFirstOrThrow();

                await tsx
                    .insertInto("measurement")
                    .values(data.measurements.map(m => ({
                        food_id: foodId,
                        nutrient_id: m.nutrientId,
                        average: m.average,
                        deviation: m.deviation ?? null,
                    })))
                    .execute();

                measurements += data.measurements.length;

                await linkReference(tsx, foodId, data);
            }

            for (const food of toUpdate) {
                const { preview: data } = food;
                const foodId = food.existingId!;

                // Las celdas vacías no borran lo que ya está guardado.
                await tsx
                    .updateTable("food")
                    .set({
                        group_id: food.groupId!,
                        ...data.foodName && { food_name: data.foodName },
                        ...data.commonName && { common_name: data.commonName },
                        ...scientificNameId(food) && { scientific_name_id: scientificNameId(food) },
                        ...data.observation && { observation: data.observation },
                        ...data.others && { others: data.others },
                        ...data.portionQuantity && { portion_quantity: data.portionQuantity },
                    })
                    .where("id", "=", foodId)
                    .execute();

                const current = await tsx
                    .selectFrom("measurement")
                    .select(["id", "nutrient_id"])
                    .where("food_id", "=", foodId)
                    .execute();

                const currentIds = new Map(current.map(m => [m.nutrient_id, m.id]));

                for (const m of data.measurements) {
                    const measurementId = currentIds.get(m.nutrientId);

                    if (measurementId) {
                        await tsx
                            .updateTable("measurement")
                            .set({
                                average: m.average,
                                deviation: m.deviation ?? null,
                            })
                            .where("id", "=", measurementId)
                            .execute();
                    } else {
                        await tsx
                            .insertInto("measurement")
                            .values({
                                food_id: foodId,
                                nutrient_id: m.nutrientId,
                                average: m.average,
                                deviation: m.deviation ?? null,
                            })
                            .execute();
                    }
                }

                measurements += data.measurements.length;

                await linkReference(tsx, foodId, data);
            }
        });

        return {
            created: toCreate.map(food => food.preview.code),
            updated: toUpdate.map(food => food.preview.code),
            skipped: updateExisting ? [] : existing.map(food => food.preview.code),
            invalid: foods.filter(food => food.preview.status === XlsxFoodStatus.INVALID).map(f => f.preview.code),
            measurements,
            referencesCreated: newReferences.length,
            scientificNamesCreated: newScientificNames.size,
        };
    }

    /**
     * Lee el archivo y decide qué pasa con cada alimento, sin escribir en la base.
     */
    private async plan(file: Buffer): Promise<ImportPlan> {
        const workbook = readBdcaWorkbook(file);
        const data = await this.getDatabaseData();
        const warnings: XlsxIssue[] = [];

        const { columns, byNutrient } = mapColumns(workbook.composition, data.nutrients);
        const references = new ReferencePlanner(data.references);
        const foodCodes = new Set(workbook.foods.map(food => food.code));
        const seenCodes = new Set<string>();
        const foods: PlannedFood[] = [];

        for (const raw of workbook.foods) {
            const food = planFood(raw, {
                data,
                composition: workbook.composition,
                byNutrient,
                duplicate: seenCodes.has(raw.code),
            });

            seenCodes.add(raw.code);

            if (food.preview.status !== XlsxFoodStatus.INVALID) {
                if (workbook.references) {
                    food.preview.referenceCode = references.resolve(workbook.references.get(raw.code), food.preview);
                }
            }

            foods.push(food);
        }

        if (!workbook.references) {
            warnings.push({ type: XlsxIssueType.MISSING_METADATA_SHEET });
        }

        const orphanRows = [...workbook.composition.rows.keys()].filter(code => !foodCodes.has(code));

        if (orphanRows.length > 0) {
            warnings.push({ type: XlsxIssueType.ROWS_WITHOUT_FOOD, value: orphanRows.join(", ") });
        }

        if (workbook.composition.duplicateCodes.length > 0) {
            warnings.push({
                type: XlsxIssueType.DUPLICATE_COMPOSITION_ROW,
                value: [...new Set(workbook.composition.duplicateCodes)].join(", "),
            });
        }

        const valid = foods.filter(food => food.preview.status !== XlsxFoodStatus.INVALID);
        const newScientificNames = new Set(valid.flatMap(food => food.newScientificName
            ? searchKey(food.newScientificName)
            : []
        ));
        const ignoredColumns = columns.filter(column => column.status !== XlsxColumnStatus.MAPPED
            && column.status !== XlsxColumnStatus.FALLBACK);
        const referencePreviews = references.previews();

        return {
            foods,
            preview: {
                summary: {
                    foods: foods.length,
                    newFoods: foods.filter(food => food.preview.status === XlsxFoodStatus.NEW).length,
                    existingFoods: foods.filter(food => food.preview.status === XlsxFoodStatus.EXISTING).length,
                    invalidFoods: foods.length - valid.length,
                    measurements: valid.reduce((total, food) => total + food.preview.measurements.length, 0),
                    newReferences: referencePreviews.filter(ref => ref.isNew).length,
                    newScientificNames: newScientificNames.size,
                    mappedColumns: columns.filter(column => column.status === XlsxColumnStatus.MAPPED).length,
                    ignoredColumns: ignoredColumns.length,
                    ignoredValues: ignoredColumns.reduce((total, column) => total + column.values, 0),
                },
                foods: foods.map(food => food.preview),
                references: referencePreviews,
                columns,
                warnings,
            },
        };
    }

    private async getDatabaseData(): Promise<DatabaseData> {
        const [groups, scientificNames, references, foods, nutrients] = await Promise.all([
            this.db
                .selectFrom("food_group")
                .select(["id", "code", "name"])
                .execute(),
            this.db
                .selectFrom("scientific_name")
                .select(["id", "name"])
                .execute(),
            this.db
                .selectFrom("reference")
                .select(["code", "text"])
                .execute(),
            this.db
                .selectFrom("food")
                .select(["id", "code"])
                .execute(),
            this.db
                .selectFrom("nutrient")
                .select(["id", "code", "measurement_unit as measurementUnit"])
                .where("code", "is not", null)
                .execute(),
        ]);

        return {
            groupsByCode: new Map(groups.map(group => [group.code.toUpperCase(), group])),
            groupsByName: new Map(groups.map(group => [searchKey(group.name), group])),
            scientificNames: new Map(scientificNames.map(name => [searchKey(name.name), name.id])),
            references,
            foods: new Map(foods.map(food => [food.code.toUpperCase(), food.id])),
            nutrients: nutrients.map(nutrient => ({
                id: nutrient.id,
                code: nutrient.code!.toUpperCase(),
                measurementUnit: nutrient.measurementUnit,
            })),
        };
    }
}

async function linkReference(
    tsx: Kysely<Database.Tables>,
    foodId: Database.BigIntString,
    food: XlsxFoodPreview
): Promise<void> {
    const { referenceCode } = food;

    if (!referenceCode || food.measurements.length === 0) {
        return;
    }

    const measurementIds = await tsx
        .selectFrom("measurement")
        .select("id")
        .where("food_id", "=", foodId)
        .where("nutrient_id", "in", food.measurements.map(m => m.nutrientId))
        .execute();

    await tsx
        .insertInto("measurement_reference")
        .ignore()
        .values(measurementIds.map(({ id }) => ({
            measurement_id: id,
            reference_code: referenceCode,
        })))
        .execute();
}

/**
 * Decide a qué nutriente va cada columna según su código y su unidad. Si varias columnas van al mismo nutriente
 * (por ejemplo ENERGÍA y ENERGÍA CORREGIDA en kcal), manda la de más a la derecha y las otras quedan de respaldo.
 */
function mapColumns(composition: RawComposition, nutrients: CatalogNutrient[]): {
    columns: XlsxColumnPreview[];
    byNutrient: Map<number, MappedColumn[]>;
} {
    const rows = [...composition.rows.values()];
    const columns: XlsxColumnPreview[] = [];
    const byNutrient = new Map<number, MappedColumn[]>();

    for (const column of composition.columns) {
        const preview: XlsxColumnPreview = {
            column: column.letter,
            ...column.code && { code: column.code },
            header: column.header,
            ...column.unit && { unit: column.unit === "ug" ? "µg" : column.unit === "kj" ? "kJ" : column.unit },
            ...column.deviationLetter && { deviationColumn: column.deviationLetter },
            status: XlsxColumnStatus.NO_CODE,
            values: rows.filter(row => parseNumber(row[column.index]).kind !== "empty").length,
        };

        columns.push(preview);

        if (!column.code) {
            continue;
        }

        const candidates = nutrients.filter(nutrient => nutrient.code === column.code);

        if (candidates.length === 0) {
            preview.status = XlsxColumnStatus.UNMAPPED;
            continue;
        }

        const match = matchNutrient(column, candidates);

        if (match.status !== XlsxColumnStatus.MAPPED) {
            preview.status = match.status;
            continue;
        }

        preview.status = XlsxColumnStatus.MAPPED;
        preview.nutrientId = match.nutrient.id;

        if (match.factor !== 1) {
            preview.factor = match.factor;
        }

        const mapped = byNutrient.get(match.nutrient.id) ?? [];
        // La columna nueva va primero: es la de más a la derecha.
        mapped.unshift({ column, factor: match.factor, preview });
        byNutrient.set(match.nutrient.id, mapped);
    }

    for (const mapped of byNutrient.values()) {
        for (const fallback of mapped.slice(1)) {
            fallback.preview.status = XlsxColumnStatus.FALLBACK;
        }
    }

    return { columns, byNutrient };
}

function matchNutrient(column: CompositionColumn, candidates: CatalogNutrient[]): ColumnMatch {
    if (!column.unit) {
        return candidates.length === 1
            ? { status: XlsxColumnStatus.MAPPED, nutrient: candidates[0]!, factor: 1 }
            : { status: XlsxColumnStatus.AMBIGUOUS };
    }

    const sameUnit = candidates.filter(nutrient => normalizeUnit(nutrient.measurementUnit) === column.unit);

    if (sameUnit.length === 1) {
        return { status: XlsxColumnStatus.MAPPED, nutrient: sameUnit[0]!, factor: 1 };
    }

    const convertible = candidates.flatMap(nutrient => {
        const unit = normalizeUnit(nutrient.measurementUnit);
        const factor = unit ? unitFactor(column.unit!, unit) : undefined;
        return factor ? [{ nutrient, factor }] : [];
    });

    if (convertible.length === 1) {
        return { status: XlsxColumnStatus.MAPPED, ...convertible[0]! };
    }

    return { status: convertible.length > 1 ? XlsxColumnStatus.AMBIGUOUS : XlsxColumnStatus.UNIT_MISMATCH };
}

function planFood(raw: RawFoodRow, context: {
    data: DatabaseData;
    composition: RawComposition;
    byNutrient: Map<number, MappedColumn[]>;
    duplicate: boolean;
}): PlannedFood {
    const { data, composition, byNutrient, duplicate } = context;
    const errors: XlsxIssue[] = [];
    const warnings: XlsxIssue[] = [];
    const planned: PlannedFood = {
        preview: {
            row: raw.row,
            code: raw.code,
            status: XlsxFoodStatus.NEW,
            measurements: [],
            errors,
            warnings,
        },
    };
    const food = planned.preview;

    if (!/^CL[A-HJ-NP-U]0[1-9]\d{0,3}$/.test(raw.code)) {
        errors.push({ type: XlsxIssueType.INVALID_CODE, value: raw.code });
    }

    if (duplicate) {
        errors.push({ type: XlsxIssueType.DUPLICATE_CODE, value: raw.code });
    }

    const group = raw.groupCode
        ? data.groupsByCode.get(raw.groupCode)
        : raw.groupName ? data.groupsByName.get(searchKey(raw.groupName)) : undefined;

    if (group) {
        planned.groupId = group.id;
        food.groupCode = group.code;
        food.groupName = group.name;
    } else if (raw.groupCode || raw.groupName) {
        errors.push({ type: XlsxIssueType.UNKNOWN_GROUP, value: raw.groupCode || raw.groupName });
    } else {
        errors.push({ type: XlsxIssueType.MISSING_GROUP });
    }

    if (!raw.foodName && !raw.commonName) {
        errors.push({ type: XlsxIssueType.MISSING_NAME });
    }

    const scientificName = raw.scientificName.split(";")[0]!.trim();
    const texts = {
        foodName: raw.foodName,
        commonName: raw.commonName,
        scientificName,
        observation: raw.description,
        others: raw.others,
    };

    for (const [field, value] of Object.entries(texts) as Array<[keyof typeof texts, string]>) {
        if (!value) {
            continue;
        }

        if (value.length > LIMITS[field]) {
            errors.push({ type: XlsxIssueType.TOO_LONG, field, max: LIMITS[field] });
        } else {
            food[field] = value;
        }
    }

    if (food.scientificName) {
        const id = data.scientificNames.get(searchKey(food.scientificName));

        if (id) {
            planned.scientificNameId = id;
        } else {
            planned.newScientificName = food.scientificName;
            food.newScientificName = true;
        }
    }

    const portion = parseNumber(raw.portion);

    if (portion.kind === "number" && Number.isInteger(portion.value) && portion.value > 0) {
        food.portionQuantity = portion.value;
    } else if (portion.kind !== "empty") {
        errors.push({
            type: XlsxIssueType.INVALID_PORTION,
            value: portion.kind === "number" ? String(portion.value) : portion.raw,
        });
    }

    if (raw.portionUnit && raw.portionUnit.toLowerCase() !== "g") {
        warnings.push({ type: XlsxIssueType.PORTION_UNIT, value: raw.portionUnit });
    }

    const row = composition.rows.get(raw.code);

    if (!row) {
        errors.push({ type: XlsxIssueType.NOT_IN_COMPOSITION });
    } else {
        food.measurements = readMeasurements(row, byNutrient, warnings);

        if (food.measurements.length === 0) {
            errors.push({ type: XlsxIssueType.NO_MEASUREMENTS });
        }
    }

    const existingId = data.foods.get(raw.code);

    if (errors.length > 0) {
        food.status = XlsxFoodStatus.INVALID;
    } else if (existingId) {
        food.status = XlsxFoodStatus.EXISTING;
        planned.existingId = existingId;
    }

    return planned;
}

function readMeasurements(
    row: unknown[],
    byNutrient: Map<number, MappedColumn[]>,
    warnings: XlsxIssue[]
): XlsxMeasurementPreview[] {
    const measurements: XlsxMeasurementPreview[] = [];

    for (const [nutrientId, mappedColumns] of byNutrient) {
        let chosen: XlsxMeasurementPreview | undefined;

        for (const { column, factor } of mappedColumns) {
            const measurement = readMeasurement(row, column, factor, warnings);

            if (measurement && !chosen) {
                chosen = { nutrientId, ...measurement };
            }
        }

        if (chosen) {
            measurements.push(chosen);
        }
    }

    return measurements;
}

function readMeasurement(
    row: unknown[],
    column: CompositionColumn,
    factor: number,
    warnings: XlsxIssue[]
): Omit<XlsxMeasurementPreview, "nutrientId"> | undefined {
    const average = parseNumber(row[column.index]);
    const deviation = column.deviationIndex !== undefined
        ? parseNumber(row[column.deviationIndex])
        : { kind: "empty" as const };
    const deviationLetter = column.deviationLetter;

    if (average.kind === "invalid") {
        warnings.push({ type: XlsxIssueType.NON_NUMERIC_VALUE, column: column.letter, value: average.raw });
        return;
    }

    if (average.kind === "empty") {
        if (deviation.kind !== "empty") {
            warnings.push({ type: XlsxIssueType.DEVIATION_WITHOUT_AVERAGE, column: deviationLetter });
        }

        return;
    }

    if (average.value < 0) {
        warnings.push({ type: XlsxIssueType.NEGATIVE_VALUE, column: column.letter, value: String(average.value) });
        return;
    }

    const value = round(average.value * factor);

    if (value > MAX_MEASUREMENT) {
        warnings.push({ type: XlsxIssueType.OUT_OF_RANGE, column: column.letter, value: String(average.value) });
        return;
    }

    const measurement: Omit<XlsxMeasurementPreview, "nutrientId"> = {
        average: value,
        column: column.letter,
    };

    if (deviation.kind === "number" && deviation.value >= 0 && round(deviation.value * factor) <= MAX_MEASUREMENT) {
        measurement.deviation = round(deviation.value * factor);
    } else if (deviation.kind !== "empty") {
        warnings.push({
            type: XlsxIssueType.INVALID_DEVIATION,
            column: deviationLetter,
            value: deviation.kind === "number" ? String(deviation.value) : deviation.raw,
        });
    }

    return measurement;
}

/**
 * Asigna la referencia de cada alimento (hoja "Metadatos"): por código si viene en CÓDIGO REFERENCIA, o por texto
 * si no. Un texto que no existe en la base se crea una sola vez, con el siguiente código libre.
 */
class ReferencePlanner {
    private readonly byCode = new Map<number, XlsxReferencePreview>();
    private readonly byText = new Map<string, XlsxReferencePreview>();
    private readonly used = new Map<number, XlsxReferencePreview>();
    private nextCode: number;

    public constructor(references: Array<{ code: number; text: string }>) {
        for (const { code, text } of references) {
            const preview = { code, text, isNew: false, foods: 0 };
            this.byCode.set(code, preview);
            this.byText.set(searchKey(text), preview);
        }

        this.nextCode = Math.max(0, ...references.map(ref => ref.code)) + 1;
    }

    public resolve(raw: RawReference | undefined, food: XlsxFoodPreview): number | undefined {
        const reference = this.find(raw);

        if (!reference) {
            food.warnings.push({ type: XlsxIssueType.NO_REFERENCE });
            return;
        }

        reference.foods++;
        this.used.set(reference.code, reference);

        return reference.code;
    }

    public previews(): XlsxReferencePreview[] {
        return [...this.used.values()].sort((a, b) => a.code - b.code);
    }

    private find(raw: RawReference | undefined): XlsxReferencePreview | undefined {
        if (!raw) {
            return;
        }

        const code = parseNumber(raw.code);

        if (code.kind === "number" && Number.isInteger(code.value) && code.value > 0) {
            const existing = this.byCode.get(code.value);

            if (existing || !raw.text) {
                return existing;
            }

            return this.add(code.value, raw.text);
        }

        if (!raw.text) {
            return;
        }

        return this.byText.get(searchKey(raw.text)) ?? this.add(this.nextCode, raw.text);
    }

    private add(code: number, text: string): XlsxReferencePreview {
        const reference = { code, text, isNew: true, foods: 0 };

        this.byCode.set(code, reference);
        this.byText.set(searchKey(text), reference);
        this.nextCode = Math.max(this.nextCode, code + 1);

        return reference;
    }
}

/** Texto para comparar sin importar mayúsculas, tildes ni espacios repetidos (como la collation de MySQL). */
function searchKey(text: string): string {
    return text
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function round(value: number): number {
    return Math.round(value * 1e5) / 1e5;
}

type CatalogNutrient = {
    id: number;
    code: string;
    measurementUnit: string;
};

type DatabaseData = {
    groupsByCode: Map<string, { id: number; code: string; name: string }>;
    groupsByName: Map<string, { id: number; code: string; name: string }>;
    scientificNames: Map<string, number>;
    references: Array<{ code: number; text: string }>;
    foods: Map<string, Database.BigIntString>;
    nutrients: CatalogNutrient[];
};

type MappedColumn = {
    column: CompositionColumn;
    factor: number;
    preview: XlsxColumnPreview;
};

type ColumnMatch =
    | { status: XlsxColumnStatus.MAPPED; nutrient: CatalogNutrient; factor: number }
    | { status: Exclude<XlsxColumnStatus, XlsxColumnStatus.MAPPED> };

type PlannedFood = {
    preview: XlsxFoodPreview;
    groupId?: number;
    scientificNameId?: number;
    newScientificName?: string;
    existingId?: Database.BigIntString;
};

type ImportPlan = {
    preview: XlsxPreview;
    foods: PlannedFood[];
};
