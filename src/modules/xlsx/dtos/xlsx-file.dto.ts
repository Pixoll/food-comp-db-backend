import { ApiProperty } from "@nestjs/swagger";

export class XlsxFileDto {
    /**
     * The BDCA spreadsheet (.xlsx or .xls).
     */
    @ApiProperty({
        type: "string",
        format: "binary",
    })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public declare file: any;
}

export class XlsxImportFileDto extends XlsxFileDto {
    /**
     * Whether to update the foods whose code already exists. If false or missing, they're left unchanged.
     */
    @ApiProperty({
        type: "boolean",
        required: false,
    })
    public declare updateExisting?: boolean;
}
