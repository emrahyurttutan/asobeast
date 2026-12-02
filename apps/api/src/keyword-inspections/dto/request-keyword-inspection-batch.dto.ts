import { ApiProperty } from '@nestjs/swagger';
import {
  KEYWORD_INSPECTION_BATCH_LIMIT,
  KeywordInspectionBatchRequest,
} from '@asobeast/shared';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { RequestKeywordInspectionDto } from './request-keyword-inspection.dto';

export class RequestKeywordInspectionBatchDto implements KeywordInspectionBatchRequest {
  @ApiProperty({
    type: [RequestKeywordInspectionDto],
    minItems: 1,
    maxItems: KEYWORD_INSPECTION_BATCH_LIMIT,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(KEYWORD_INSPECTION_BATCH_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => RequestKeywordInspectionDto)
  items!: RequestKeywordInspectionDto[];
}
