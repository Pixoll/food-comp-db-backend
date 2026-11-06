import { IsOptional } from "@decorators";
import { IsNotEmpty, IsString } from "class-validator";

export class GetReferencesQueryDto {
    /**
     * Part of the content of the reference. If omitted, all references are returned.
     *
     * @example "A Study on Beef Quality"
     */
    @IsString()
    @IsNotEmpty()
    @IsOptional()
    public declare text?: string;
}
