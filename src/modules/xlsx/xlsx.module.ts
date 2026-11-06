import { Module } from "@nestjs/common";
import { XlsxController } from "./xlsx.controller";
import { XlsxService } from "./xlsx.service";

@Module({
    providers: [XlsxService],
    controllers: [XlsxController],
})
export class XlsxModule {
}
