import { ApiResponses, UploadedXlsxFile, UseFileInterceptor } from "@decorators";
import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";
import { UseAuthGuard } from "../auth";
import { XlsxFileDto, XlsxImportFileDto } from "./dtos";
import { XlsxImportResult, XlsxPreview } from "./entities";
import { XlsxService } from "./xlsx.service";

const tenMiB = 10 * (1 << 20);

@Controller("xlsx")
export class XlsxController {
    public constructor(private readonly xlsxService: XlsxService) {
    }

    /**
     * Read a BDCA spreadsheet and show what would be imported, without saving anything.
     *
     * @remarks Each food is flagged as `new`, `existing` or `invalid`, and each nutrient column says which nutrient
     * it's imported into (matched by the nutrient's `code`) or why it's ignored.
     */
    @Post("preview")
    @UseAuthGuard()
    @UseFileInterceptor(XlsxFileDto, "The BDCA spreadsheet.")
    @HttpCode(HttpStatus.OK)
    @ApiResponses({
        ok: {
            description: "What the file would import.",
            type: XlsxPreview,
        },
        badRequest: "The file is missing the expected sheets or columns.",
        unprocessableEntity: "The file isn't a spreadsheet or is too large.",
    })
    public async previewXlsx(@UploadedXlsxFile(tenMiB) file: Express.Multer.File): Promise<XlsxPreview> {
        return await this.xlsxService.preview(file.buffer);
    }

    /**
     * Import the foods of a BDCA spreadsheet in a single transaction.
     *
     * @remarks New foods are created. Existing foods are updated only if `updateExisting` is true: their measurements
     * in the file are created or replaced, and empty cells don't clear saved data. Foods with errors are skipped.
     */
    @Post("import")
    @UseAuthGuard()
    @UseFileInterceptor(XlsxImportFileDto, "The BDCA spreadsheet and the import options.")
    @HttpCode(HttpStatus.CREATED)
    @ApiResponses({
        created: {
            description: "Foods imported successfully.",
            type: XlsxImportResult,
        },
        badRequest: "The file is missing the expected sheets or columns.",
        unprocessableEntity: "The file isn't a spreadsheet or is too large.",
    })
    public async importXlsx(
        @UploadedXlsxFile(tenMiB) file: Express.Multer.File,
        @Body("updateExisting") updateExisting?: string | boolean
    ): Promise<XlsxImportResult> {
        return await this.xlsxService.import(file.buffer, updateExisting === true || updateExisting === "true");
    }
}
