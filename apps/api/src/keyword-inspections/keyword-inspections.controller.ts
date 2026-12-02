import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  KeywordInspection,
  KeywordInspectionBatch,
  KeywordInspectionList,
} from '@asobeast/shared';
import { SpendsStoreCapacity } from '../auth/decorators/spends-store-capacity.decorator';
import { OnDemandLimiter } from '../auth/on-demand.limiter';
import { QueuesWork } from '../redis/queues-work.decorator';
import { ListKeywordInspectionsQueryDto } from './dto/list-keyword-inspections-query.dto';
import { RequestKeywordInspectionBatchDto } from './dto/request-keyword-inspection-batch.dto';
import { RequestKeywordInspectionDto } from './dto/request-keyword-inspection.dto';
import {
  InspectionAllowance,
  KeywordInspectionsService,
} from './keyword-inspections.service';

const answers = (definition: string): string =>
  `A ${definition}, as defined in docs/api-reference/keyword-inspections.schema.json of the AsoBeast repository`;

@ApiTags('keyword-inspections')
@Controller('keyword-inspections')
export class KeywordInspectionsController {
  constructor(
    private readonly inspections: KeywordInspectionsService,
    private readonly limiter: OnDemandLimiter,
  ) {}

  @Post()
  @QueuesWork()
  @SpendsStoreCapacity()
  @HttpCode(202)
  @ApiAcceptedResponse({ description: answers('KeywordInspection') })
  @ApiOperation({
    summary: 'Inspect any keyword in one storefront',
    description:
      'Queues a live inspection of a keyword the workspace does not need to track: the top 50 search results, the store autocomplete, popularity, difficulty and opportunity with their source and confidence, and a competition summary of the top 10. Answers at once with the pending inspection; poll GET /keyword-inspections/{id} until status is DONE or FAILED. An inspection of the same keyword and storefront that is still pending is answered instead of queuing another. A queued inspection spends one on demand score of the daily allowance; a request the validation refuses, a repeat of a pending inspection and an inspection that could not be queued spend nothing.',
  })
  async request(
    @Body() dto: RequestKeywordInspectionDto,
  ): Promise<KeywordInspection> {
    return this.inspections.request(dto, await this.allowance());
  }

  @Post('batch')
  @QueuesWork()
  @SpendsStoreCapacity()
  @HttpCode(202)
  @ApiAcceptedResponse({ description: answers('KeywordInspectionBatch') })
  @ApiOperation({
    summary: 'Inspect up to 20 keywords in one request',
    description:
      'Queues an inspection for each item, in order, exactly as POST /keyword-inspections would, and answers every inspection in the order of the items. An item whose keyword and storefront already have a pending inspection answers that one, so a repeated item or a resent batch queues nothing twice. The whole batch is validated first: an invalid item answers 400 naming it as items.<index> and queues nothing. Each queued item spends one on demand score; when the allowance runs out the request answers 429, the items before it stay queued and resending the batch later queues only the rest.',
  })
  requestBatch(
    @Body() dto: RequestKeywordInspectionBatchDto,
  ): Promise<KeywordInspectionBatch> {
    return this.inspections.requestMany(dto.items, () => this.allowance());
  }

  @Get()
  @ApiOkResponse({ description: answers('KeywordInspectionList') })
  @ApiOperation({
    summary: 'List keyword inspections',
    description:
      'Lists the inspections of the workspace, newest first, optionally filtered to one keyword, store or storefront. Reads stored rows only.',
  })
  list(
    @Query() query: ListKeywordInspectionsQueryDto,
  ): Promise<KeywordInspectionList> {
    return this.inspections.list(query);
  }

  @Get(':inspectionId')
  @ApiOkResponse({ description: answers('KeywordInspection') })
  @ApiOperation({
    summary: 'Read one keyword inspection',
    description:
      'Answers the inspection with its search results, suggestions, scores and competition summary, and the change since the previous completed inspection of the same keyword and storefront. Reads stored rows only.',
  })
  get(@Param('inspectionId') id: string): Promise<KeywordInspection> {
    return this.inspections.get(id);
  }

  @Delete(':inspectionId')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The inspection was deleted' })
  @ApiOperation({ summary: 'Delete a keyword inspection' })
  remove(@Param('inspectionId') id: string): Promise<void> {
    return this.inspections.remove(id);
  }

  private async allowance(): Promise<InspectionAllowance> {
    const charge = await this.limiter.charge('score');
    return {
      spend: () => this.limiter.spend(charge),
      refund: () => this.limiter.refund(charge),
    };
  }
}
