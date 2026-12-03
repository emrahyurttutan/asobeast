import { Injectable, NotFoundException } from '@nestjs/common';
import { Store } from '@prisma/client';
import {
  AppStoreLocalization,
  assertStorefront,
  defaultLocalizationIn,
  KeywordCoverageRow,
  MetadataFieldAudit,
  TrackedKeywordItem,
} from '@asobeast/shared';
import { ListingTexts } from '../apps/listing-texts';
import { missingListing } from '../apps/missing-listing';
import { KeywordsService } from '../keywords/keywords.service';
import { PrismaService } from '../prisma/prisma.service';
import { competitorNames } from './competitor-names';
import { loadCoverageSources } from './coverage-sources';
import {
  CoverageSources,
  judgeKeywordCoverage,
} from './keyword-coverage-judge';
import {
  lintContextOf,
  listingFieldAudits,
  listingFieldTexts,
} from './listing-field-audits';
import { keywordFieldOf } from './listing-surfaces';

export type JudgedCoverageRow = KeywordCoverageRow & { listingCountry: string };

export interface DraftApp {
  id: string;
  store: Store;
  name: string | null;
  country: string;
  defaultLocalization: string | null;
}

export interface DraftSources {
  app: DraftApp;
  market: string;
  localization: AppStoreLocalization | null;
  viewLocalization: AppStoreLocalization;
  active: TrackedKeywordItem[];
  competitorNames: string[];
  coverage: CoverageSources;
  view: ListingTexts | undefined;
}

export function draftFieldAudits(sources: DraftSources): MetadataFieldAudit[] {
  const { app, coverage, viewLocalization } = sources;
  const texts = listingFieldTexts(
    sources.view,
    app.store === Store.APP_STORE
      ? keywordFieldOf(coverage.keywordFields, viewLocalization)
      : '',
  );
  return listingFieldAudits(
    app.store,
    texts,
    lintContextOf(texts, {
      appName: app.name,
      competitorNames: sources.competitorNames,
      trackedKeywords: sources.active.map((item) => item.text),
    }),
  );
}

export function draftCoverageRows(sources: DraftSources): JudgedCoverageRow[] {
  return sources.active.map((item) => {
    const { fields, listingCountry, uncovered, wordsSplit } =
      judgeKeywordCoverage(sources.app, item, sources.coverage);
    return {
      keywordId: item.keywordId,
      text: item.text,
      bucket: item.bucket,
      fields,
      uncovered,
      ...(wordsSplit ? { wordsSplit } : {}),
      country: item.country,
      listingCountry,
    };
  });
}

@Injectable()
export class ListingDraftSources {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keywords: KeywordsService,
  ) {}

  async app(appId: string): Promise<DraftApp> {
    const app = await this.prisma.app.findFirst({
      where: { id: appId },
      select: {
        id: true,
        store: true,
        name: true,
        country: true,
        defaultLocalization: true,
      },
    });
    if (!app) {
      throw new NotFoundException(`App ${appId} not found`);
    }
    return app;
  }

  async load(
    app: DraftApp,
    country: string | undefined,
    localization: AppStoreLocalization | null,
  ): Promise<DraftSources> {
    const market = country ?? app.country;
    if (market !== app.country) {
      assertStorefront(app.store, market);
    }
    const [tracked, competitors] = await Promise.all([
      this.keywords.listTracked(app.id, undefined, country, {
        brandFacts: app.store === Store.APP_STORE,
      }),
      competitorNames(this.prisma, app.id),
    ]);
    const active = tracked.filter((item) => item.active);
    const { sources, view } = await loadCoverageSources(
      this.prisma,
      app,
      active.map((item) => item.country),
      { market, localization },
    );
    if (localization !== null && !view) {
      throw missingListing(market, localization);
    }
    if (market !== app.country && !view) {
      throw missingListing(market);
    }
    return {
      app,
      market,
      localization,
      viewLocalization: localization ?? defaultLocalizationIn(app, market),
      active,
      competitorNames: competitors,
      coverage: sources,
      view,
    };
  }
}
