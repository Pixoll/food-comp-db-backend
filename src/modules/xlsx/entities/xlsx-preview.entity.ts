// noinspection JSUnusedGlobalSymbols

export enum XlsxFoodStatus {
    NEW = "new",
    EXISTING = "existing",
    INVALID = "invalid",
}

export enum XlsxColumnStatus {
    /** The column is imported into `nutrientId`. */
    MAPPED = "mapped",
    /** Another column maps to the same nutrient and has priority; this one is used only when that one is empty. */
    FALLBACK = "fallback",
    /** No nutrient in the catalog has this code. */
    UNMAPPED = "unmapped",
    /** The column has no code in row 3. */
    NO_CODE = "no_code",
    /** A nutrient has this code, but its unit can't be converted from the column's unit. */
    UNIT_MISMATCH = "unit_mismatch",
    /** Several nutrients have this code and the column's unit doesn't say which one it is. */
    AMBIGUOUS = "ambiguous",
}

export enum XlsxIssueType {
    INVALID_CODE = "invalid_code",
    DUPLICATE_CODE = "duplicate_code",
    MISSING_GROUP = "missing_group",
    UNKNOWN_GROUP = "unknown_group",
    MISSING_NAME = "missing_name",
    TOO_LONG = "too_long",
    INVALID_PORTION = "invalid_portion",
    NOT_IN_COMPOSITION = "not_in_composition",
    NO_MEASUREMENTS = "no_measurements",
    NON_NUMERIC_VALUE = "non_numeric_value",
    NEGATIVE_VALUE = "negative_value",
    OUT_OF_RANGE = "out_of_range",
    INVALID_DEVIATION = "invalid_deviation",
    DEVIATION_WITHOUT_AVERAGE = "deviation_without_average",
    PORTION_UNIT = "portion_unit",
    NO_REFERENCE = "no_reference",
    ROWS_WITHOUT_FOOD = "rows_without_food",
    DUPLICATE_COMPOSITION_ROW = "duplicate_composition_row",
    MISSING_METADATA_SHEET = "missing_metadata_sheet",
}

export class XlsxIssue {
    /**
     * The kind of problem.
     *
     * @example "non_numeric_value"
     */
    public declare type: XlsxIssueType;

    /**
     * The spreadsheet column, when the problem is in a specific cell.
     *
     * @example "H"
     */
    public declare column?: string;

    /**
     * The food field, for `too_long`.
     *
     * @example "observation"
     */
    public declare field?: string;

    /**
     * The offending value.
     *
     * @example "trazas"
     */
    public declare value?: string;

    /**
     * The maximum length, for `too_long`.
     *
     * @example 200
     */
    public declare max?: number;
}

export class XlsxMeasurementPreview {
    /**
     * The ID of the nutrient.
     *
     * @example 6
     */
    public declare nutrientId: number;

    /**
     * The average value, already converted to the nutrient's unit.
     *
     * @example 20.3
     */
    public declare average: number;

    /**
     * The deviation, already converted to the nutrient's unit.
     *
     * @example 0.2
     */
    public declare deviation?: number;

    /**
     * The spreadsheet column the value comes from.
     *
     * @example "H"
     */
    public declare column: string;
}

export class XlsxFoodPreview {
    /**
     * The row of the food in the "Alimentos" sheet.
     *
     * @example 3
     */
    public declare row: number;

    /**
     * The code of the food (ID_ALIMENTO).
     *
     * @example "CLE02"
     */
    public declare code: string;

    /**
     * Whether the food will be created, already exists, or can't be imported.
     */
    public declare status: XlsxFoodStatus;

    /**
     * NOMBRE DEL ALIMENTO.
     *
     * @example "Marau, fresco"
     */
    public declare foodName?: string;

    /**
     * NOMBRE SINONIMO.
     *
     * @example "Bohemio"
     */
    public declare commonName?: string;

    /**
     * NOMBRE CIENTÍFICO, without the author (the text after ";").
     *
     * @example "Myripristis tiki"
     */
    public declare scientificName?: string;

    /**
     * Whether the scientific name will be created.
     */
    public declare newScientificName?: boolean;

    /**
     * COD_GRUPO.
     *
     * @example "E"
     */
    public declare groupCode?: string;

    /**
     * The name of the group in the database.
     *
     * @example "Pescados y mariscos"
     */
    public declare groupName?: string;

    /**
     * DESCRIPCIÓN, stored as the observation.
     *
     * @example "Marau, músculo, fresco, pescado"
     */
    public declare observation?: string;

    /**
     * OTROS.
     *
     * @example "Isla de Pascua, Región de Valparaíso, Chile"
     */
    public declare others?: string;

    /**
     * PORCIÓN, in grams.
     *
     * @example 100
     */
    public declare portionQuantity?: number;

    /**
     * The reference linked to all the food's measurements.
     *
     * @example 12
     */
    public declare referenceCode?: number;

    /**
     * The measurements that will be saved.
     */
    public declare measurements: XlsxMeasurementPreview[];

    /**
     * Problems that prevent importing the food.
     */
    public declare errors: XlsxIssue[];

    /**
     * Values that will be skipped or details to review. They don't prevent the import.
     */
    public declare warnings: XlsxIssue[];
}

export class XlsxReferencePreview {
    /**
     * The code of the reference.
     *
     * @example 12
     */
    public declare code: number;

    /**
     * The text of the reference.
     *
     * @example "Informe 22/2008 CIDGRA, Facultad de Ciencias Químicas y Farmacéuticas, Universidad de Chile."
     */
    public declare text: string;

    /**
     * Whether the reference will be created.
     */
    public declare isNew: boolean;

    /**
     * How many foods of the file use it.
     *
     * @example 4
     */
    public declare foods: number;
}

export class XlsxColumnPreview {
    /**
     * The spreadsheet column.
     *
     * @example "H"
     */
    public declare column: string;

    /**
     * The code in row 3, without the angle brackets.
     *
     * @example "PROCNT"
     */
    public declare code?: string;

    /**
     * The description in row 4.
     *
     * @example "PROTEÍNA promedio (g)"
     */
    public declare header: string;

    /**
     * The unit read from the description.
     *
     * @example "g"
     */
    public declare unit?: string;

    /**
     * The column holding the deviation of this one.
     *
     * @example "I"
     */
    public declare deviationColumn?: string;

    /**
     * How the column is used.
     */
    public declare status: XlsxColumnStatus;

    /**
     * The nutrient the column is imported into.
     *
     * @example 6
     */
    public declare nutrientId?: number;

    /**
     * Factor applied to convert the column's unit to the nutrient's unit, when they differ.
     *
     * @example 1000
     */
    public declare factor?: number;

    /**
     * How many foods have a value in this column.
     *
     * @example 52
     */
    public declare values: number;
}

export class XlsxPreviewSummary {
    /**
     * Foods in the "Alimentos" sheet.
     *
     * @example 79
     */
    public declare foods: number;

    /**
     * Foods that will be created.
     *
     * @example 75
     */
    public declare newFoods: number;

    /**
     * Valid foods whose code already exists.
     *
     * @example 3
     */
    public declare existingFoods: number;

    /**
     * Foods with errors.
     *
     * @example 1
     */
    public declare invalidFoods: number;

    /**
     * Measurements of the valid foods.
     *
     * @example 1830
     */
    public declare measurements: number;

    /**
     * References that will be created.
     *
     * @example 9
     */
    public declare newReferences: number;

    /**
     * Scientific names that will be created.
     *
     * @example 40
     */
    public declare newScientificNames: number;

    /**
     * Columns imported into a nutrient.
     *
     * @example 31
     */
    public declare mappedColumns: number;

    /**
     * Nutrient columns that aren't imported.
     *
     * @example 140
     */
    public declare ignoredColumns: number;

    /**
     * Values in columns that aren't imported.
     *
     * @example 2300
     */
    public declare ignoredValues: number;
}

export class XlsxPreview {
    /**
     * Counts for the whole file.
     */
    public declare summary: XlsxPreviewSummary;

    /**
     * Every food of the "Alimentos" sheet, in order.
     */
    public declare foods: XlsxFoodPreview[];

    /**
     * The references used by the file.
     */
    public declare references: XlsxReferencePreview[];

    /**
     * Every nutrient column of the "Composición alimentos" sheet.
     */
    public declare columns: XlsxColumnPreview[];

    /**
     * Problems with the file as a whole.
     */
    public declare warnings: XlsxIssue[];
}

export class XlsxImportResult {
    /**
     * Codes of the foods created.
     *
     * @example ["CLD01", "CLE02"]
     */
    public declare created: string[];

    /**
     * Codes of the existing foods updated.
     *
     * @example ["CLE03"]
     */
    public declare updated: string[];

    /**
     * Codes of the existing foods left unchanged.
     *
     * @example []
     */
    public declare skipped: string[];

    /**
     * Codes of the foods not imported because of errors.
     *
     * @example ["CLX99"]
     */
    public declare invalid: string[];

    /**
     * Measurements created or updated.
     *
     * @example 1830
     */
    public declare measurements: number;

    /**
     * References created.
     *
     * @example 9
     */
    public declare referencesCreated: number;

    /**
     * Scientific names created.
     *
     * @example 40
     */
    public declare scientificNamesCreated: number;
}
