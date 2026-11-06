import { BadRequestException } from "@nestjs/common";
import XLSX from "xlsx";

/**
 * Lectura del Excel BDCA 2026 sin tocar la base de datos. Devuelve las filas tal como vienen, ya ubicadas por
 * encabezado, para que {@link XlsxService} las valide contra la base.
 *
 * Hojas que se leen:
 * - "Alimentos": una fila por alimento (ID_ALIMENTO, COD_GRUPO, NOMBRE DEL ALIMENTO, ...).
 * - "Composición alimentos": fila 3 con los códigos entre <> (por ejemplo <PROCNT>), fila 4 con ID_ALIMENTO y la
 *   descripción de cada columna (de ahí sale la unidad), y desde la fila 5 los valores. Una columna "VARIATION/ SD"
 *   o con "desviación" en el encabezado es la desviación de la columna de valor anterior.
 * - "Metadatos" (opcional): código y texto de la referencia de cada alimento.
 */

export type Unit = "g" | "mg" | "ug" | "kj" | "kcal";

export type RawFoodRow = {
    /** Fila en la hoja (1 = primera fila). */
    row: number;
    code: string;
    groupCode: string;
    groupName: string;
    foodName: string;
    scientificName: string;
    commonName: string;
    description: string;
    portion: unknown;
    portionUnit: string;
    others: string;
};

export type CompositionColumn = {
    index: number;
    letter: string;
    /** Código sin los <>, en mayúsculas. Indefinido si la columna no tiene código. */
    code?: string;
    header: string;
    unit?: Unit;
    deviationIndex?: number;
    deviationLetter?: string;
};

export type RawComposition = {
    columns: CompositionColumn[];
    rows: Map<string, unknown[]>;
    duplicateCodes: string[];
};

export type RawReference = {
    code: unknown;
    text: string;
};

export type RawWorkbook = {
    foods: RawFoodRow[];
    composition: RawComposition;
    references?: Map<string, RawReference>;
};

const SHEETS = {
    foods: "ALIMENTOS",
    composition: "COMPOSICION ALIMENTOS",
    metadata: "METADATOS",
} as const;

export function readBdcaWorkbook(buffer: Buffer): RawWorkbook {
    let workbook: XLSX.WorkBook;

    try {
        workbook = XLSX.read(buffer, {
            cellFormula: false,
            cellHTML: false,
            cellText: false,
        });
    } catch {
        throw new BadRequestException("The file could not be read as a spreadsheet");
    }

    const foodsSheet = findSheet(workbook, SHEETS.foods, 0);
    const compositionSheet = findSheet(workbook, SHEETS.composition, 1);
    const metadataSheet = findSheet(workbook, SHEETS.metadata, 2);

    if (!foodsSheet || !compositionSheet) {
        throw new BadRequestException("The file must have the sheets \"Alimentos\" and \"Composición alimentos\"");
    }

    return {
        foods: readFoods(sheetRows(foodsSheet)),
        composition: readComposition(sheetRows(compositionSheet)),
        references: metadataSheet ? readReferences(sheetRows(metadataSheet)) : undefined,
    };
}

function readFoods(rows: unknown[][]): RawFoodRow[] {
    const headerIndex = rows.findIndex(row => row.some(cell => normalize(cell) === "ID_ALIMENTO"));

    if (headerIndex === -1) {
        throw new BadRequestException("Sheet \"Alimentos\" must have an ID_ALIMENTO column");
    }

    const header = rows[headerIndex]!.map(normalize);
    const column = (...names: string[]): number => header.findIndex(cell => names.includes(cell));

    const columns = {
        code: column("ID_ALIMENTO"),
        groupCode: column("COD_GRUPO"),
        groupName: column("GRUPO"),
        foodName: column("NOMBRE DEL ALIMENTO"),
        scientificName: column("NOMBRE CIENTIFICO"),
        commonName: column("NOMBRE SINONIMO"),
        description: column("DESCRIPCION"),
        portion: column("PORCION"),
        portionUnit: column("UNIDAD PORCION"),
        others: column("OTROS"),
    };

    if (columns.foodName === -1 || (columns.groupCode === -1 && columns.groupName === -1)) {
        throw new BadRequestException(
            "Sheet \"Alimentos\" must have the columns NOMBRE DEL ALIMENTO and COD_GRUPO (or GRUPO)"
        );
    }

    const text = (row: unknown[], index: number): string => index === -1 ? "" : cellText(row[index]);
    const foods: RawFoodRow[] = [];

    for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i]!;
        const code = text(row, columns.code).toUpperCase();

        // Las filas de la plantilla tienen la fórmula del ID pero quedan vacías hasta que se llenan.
        if (!code) {
            continue;
        }

        foods.push({
            row: i + 1,
            code,
            groupCode: text(row, columns.groupCode).toUpperCase(),
            groupName: text(row, columns.groupName),
            foodName: text(row, columns.foodName),
            scientificName: text(row, columns.scientificName),
            commonName: text(row, columns.commonName),
            description: text(row, columns.description),
            portion: columns.portion === -1 ? "" : row[columns.portion],
            portionUnit: text(row, columns.portionUnit),
            others: text(row, columns.others),
        });
    }

    return foods;
}

function readComposition(rows: unknown[][]): RawComposition {
    const headerIndex = rows.findIndex(row => normalize(row[0]) === "ID_ALIMENTO");

    if (headerIndex < 1) {
        throw new BadRequestException(
            "Sheet \"Composición alimentos\" must have ID_ALIMENTO in column A and the nutrient codes in the row above"
        );
    }

    const codeRow = rows[headerIndex - 1]!;
    const headerRow = rows[headerIndex]!;
    const width = Math.max(codeRow.length, headerRow.length);
    const columns: CompositionColumn[] = [];
    let lastValueColumn: CompositionColumn | undefined;

    for (let index = 1; index < width; index++) {
        const codeText = cellText(codeRow[index]);
        const header = cellText(headerRow[index]);

        if (!codeText && !header) {
            continue;
        }

        if (normalize(header).startsWith("PORCION")) {
            continue;
        }

        if (isDeviationColumn(codeText, header)) {
            if (lastValueColumn && lastValueColumn.deviationIndex === undefined) {
                lastValueColumn.deviationIndex = index;
                lastValueColumn.deviationLetter = XLSX.utils.encode_col(index);
            }

            continue;
        }

        lastValueColumn = {
            index,
            letter: XLSX.utils.encode_col(index),
            code: parseNutrientCode(codeText),
            header: header || codeText,
            unit: parseUnit(header),
        };

        columns.push(lastValueColumn);
    }

    const compositionRows = new Map<string, unknown[]>();
    const duplicateCodes: string[] = [];

    for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i]!;
        const code = cellText(row[0]).toUpperCase();

        if (!code) {
            continue;
        }

        if (compositionRows.has(code)) {
            duplicateCodes.push(code);
            continue;
        }

        compositionRows.set(code, row);
    }

    return {
        columns,
        rows: compositionRows,
        duplicateCodes,
    };
}

function readReferences(rows: unknown[][]): Map<string, RawReference> {
    const references = new Map<string, RawReference>();
    const headerIndex = rows.findIndex(row => normalize(row[0]) === "ID_ALIMENTO");

    if (headerIndex === -1) {
        return references;
    }

    const header = rows[headerIndex]!.map(normalize);
    const codeIndex = indexOrDefault(header.findIndex(cell => cell.startsWith("CODIGO REFERENCIA")), 1);
    const textIndex = indexOrDefault(header.findIndex(cell => cell.startsWith("LABORATORIO")), codeIndex + 1);

    for (let i = headerIndex + 1; i < rows.length; i++) {
        const row = rows[i]!;
        const foodCode = cellText(row[0]).toUpperCase();

        if (!foodCode || references.has(foodCode)) {
            continue;
        }

        references.set(foodCode, {
            code: row[codeIndex],
            text: cellText(row[textIndex]),
        });
    }

    return references;
}

/**
 * Unidad escrita en el encabezado de una columna: "PROTEÍNA promedio (g)", "g/100 g", "Vitamina E promedio (μg)",
 * "ENERGÍA CORREGIDA (kJ)".
 */
export function parseUnit(text: string): Unit | undefined {
    const match = /(?:^|[^a-z])(kj|kcal|mcg|ug|mg|g)(?![a-z])/.exec(text.replace(/[µμ]/g, "u").toLowerCase());

    if (!match) {
        return undefined;
    }

    return match[1] === "mcg" ? "ug" : match[1] as Unit;
}

/**
 * Unidad de un nutriente de la base ("µg", "kJ", ...) en el mismo formato que {@link parseUnit}.
 */
export function normalizeUnit(unit: string): Unit | undefined {
    return parseUnit(`(${unit.trim()})`);
}

/** Potencia de 10 de cada unidad de masa respecto al gramo. */
const MASS_EXPONENT: Partial<Record<Unit, number>> = {
    g: 0,
    mg: -3,
    ug: -6,
};

/**
 * Factor para pasar un valor de `from` a `to`, o indefinido si no se pueden convertir (por ejemplo kJ y g).
 */
export function unitFactor(from: Unit, to: Unit): number | undefined {
    if (from === to) {
        return 1;
    }

    const fromExponent = MASS_EXPONENT[from];
    const toExponent = MASS_EXPONENT[to];

    return fromExponent !== undefined && toExponent !== undefined ? 10 ** (fromExponent - toExponent) : undefined;
}

export type ParsedNumber =
    | { kind: "empty" }
    | { kind: "number"; value: number }
    | { kind: "invalid"; raw: string };

/**
 * Valor numérico de una celda. Acepta coma decimal. Celdas vacías o con "-" cuentan como vacías; "trazas", rangos y
 * otros textos se devuelven como inválidos para avisarlos en la vista previa.
 */
export function parseNumber(value: unknown): ParsedNumber {
    if (typeof value === "number") {
        return Number.isFinite(value) ? { kind: "number", value } : { kind: "invalid", raw: String(value) };
    }

    const text = cellText(value);

    if (!text || /^-+$/.test(text)) {
        return { kind: "empty" };
    }

    const normalized = text.replace(/\s/g, "").replace(",", ".");

    if (/^-?\d+(\.\d+)?$/.test(normalized) || /^-?\.\d+$/.test(normalized)) {
        return { kind: "number", value: Number(normalized) };
    }

    return { kind: "invalid", raw: text };
}

export function cellText(value: unknown): string {
    if (typeof value === "string") {
        return value.replace(/\s+/g, " ").trim();
    }

    if (typeof value === "number" || typeof value === "boolean") {
        return String(value);
    }

    return value instanceof Date ? value.toISOString() : "";
}

function normalize(value: unknown): string {
    return cellText(value)
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toUpperCase();
}

function isDeviationColumn(codeText: string, header: string): boolean {
    return /VARIATION|\bSD\b/i.test(codeText) || /DESVIACION|VARIACION/.test(normalize(header));
}

function parseNutrientCode(text: string): string | undefined {
    const code = /^<\s*([A-Za-z0-9_-]+)\s*>$/.exec(text)?.[1] ?? (/^[A-Z0-9_-]+$/.test(text) ? text : undefined);

    return code?.toUpperCase();
}

function findSheet(workbook: XLSX.WorkBook, name: string, fallbackIndex: number): XLSX.WorkSheet | undefined {
    const sheetName = workbook.SheetNames.find(sheet => normalize(sheet) === name)
        ?? workbook.SheetNames[fallbackIndex];

    return sheetName ? workbook.Sheets[sheetName] : undefined;
}

function sheetRows(sheet: XLSX.WorkSheet): unknown[][] {
    return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: "",
        raw: true,
        blankrows: true,
    });
}

function indexOrDefault(index: number, fallback: number): number {
    return index === -1 ? fallback : index;
}
