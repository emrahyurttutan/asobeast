import type {
  KeywordInspection,
  KeywordInspectionBatch,
  KeywordInspectionBatchRequest,
  KeywordInspectionList,
  KeywordInspectionRequest,
  KeywordInspectionSummary,
} from './keyword-inspections';

export interface KeywordInspectionExamples {
  request: KeywordInspectionRequest;
  batchRequest: KeywordInspectionBatchRequest;
  pending: KeywordInspection;
  done: KeywordInspection;
  failed: KeywordInspection;
  list: KeywordInspectionList;
  batch: KeywordInspectionBatch;
}

const REQUEST: KeywordInspectionRequest = {
  keyword: 'idle miner',
  store: 'APP_STORE',
  country: 'us',
};

type Unscored = Omit<
  KeywordInspection,
  | 'id'
  | 'keywordId'
  | 'keyword'
  | 'store'
  | 'country'
  | 'status'
  | 'requestedAt'
  | 'startedAt'
>;

const NOT_SCORED: Unscored = {
  completedAt: null,
  volume: null,
  difficulty100: null,
  opportunity: null,
  resultCount: null,
  provenance: null,
  suggestReach: null,
  signals: null,
  competition: null,
  results: [],
  suggestions: [],
  previous: null,
  failure: null,
};

const PENDING: KeywordInspection = {
  id: 'cm0ins0000000000000000003',
  keywordId: 'cm0kwd0000000000000000002',
  keyword: 'idle',
  store: 'APP_STORE',
  country: 'us',
  status: 'PENDING',
  requestedAt: '2026-12-02T09:00:04.000Z',
  startedAt: null,
  ...NOT_SCORED,
};

const DONE: KeywordInspection = {
  id: 'cm0ins0000000000000000002',
  keywordId: 'cm0kwd0000000000000000001',
  keyword: 'idle miner',
  store: 'APP_STORE',
  country: 'us',
  status: 'DONE',
  requestedAt: '2026-12-02T09:00:00.000Z',
  startedAt: '2026-12-02T09:00:03.000Z',
  completedAt: '2026-12-02T09:00:09.000Z',
  volume: 46.2,
  difficulty100: 71.5,
  opportunity: 28.5,
  resultCount: 50,
  provenance: {
    source: 'APPLE_SEARCH_SIGNALS',
    formulaVersion: 'app-store-v5',
    confidence: 'HIGH',
  },
  suggestReach: 'hit',
  signals: {
    suggestReach: 'hit',
    suggestPrefixLength: 4,
    suggestPosition: 1,
    serpRelevance: 0.8,
    medianRatingCount: 48_000,
    flags: [],
    officialPopularity: null,
    estimatedTraffic: 4.62,
  },
  competition: {
    topCount: 10,
    medianRatingCount: 48_000,
    strongestRatingCount: 1_250_000,
    averageRating: 4.6,
    exactTitleMatches: 3,
    titleMatches: 6,
    appsOverHundredThousandRatings: 4,
    medianDaysSinceUpdate: 21,
    freshlyUpdated: 7,
  },
  results: [
    {
      position: 1,
      storeAppId: '1116645064',
      title: 'Idle Miner Tycoon: Gold Games',
      developer: 'Kolibri Games',
      iconUrl:
        'https://is1-ssl.mzstatic.com/image/thumb/idle-miner/512x512bb.jpg',
      ratingAvg: 4.7,
      ratingCount: 1_250_000,
      releasedAt: '2016-05-26T07:00:00.000Z',
      updatedAt: '2026-11-24T16:12:00.000Z',
      titleMatch: 'phrase',
      titleSegments: [
        { text: 'Idle', match: 'exact' },
        { text: ' ', match: 'none' },
        { text: 'Miner', match: 'exact' },
        { text: ' Tycoon: Gold Games', match: 'none' },
      ],
    },
    {
      position: 2,
      storeAppId: '1474891200',
      title: 'Deep Town: Mining Factory',
      developer: null,
      iconUrl: null,
      ratingAvg: 4.5,
      ratingCount: 61_000,
      releasedAt: null,
      updatedAt: null,
      titleMatch: 'none',
      titleSegments: [{ text: 'Deep Town: Mining Factory', match: 'none' }],
    },
  ],
  suggestions: [
    { position: 1, term: 'idle miner tycoon' },
    { position: 2, term: 'idle miner' },
    { position: 3, term: 'idle miner games' },
  ],
  previous: {
    inspectionId: 'cm0ins0000000000000000001',
    completedAt: '2026-11-25T09:00:08.000Z',
    volume: 44.9,
    difficulty100: 70.8,
    resultCount: 50,
    entered: [{ storeAppId: '1474891200', title: 'Deep Town: Mining Factory' }],
    left: [{ storeAppId: '1453016110', title: 'Mining Inc.' }],
  },
  failure: null,
};

const FAILED: KeywordInspection = {
  id: 'cm0ins0000000000000000004',
  keywordId: 'cm0kwd0000000000000000003',
  keyword: 'oyun',
  store: 'GOOGLE_PLAY',
  country: 'tr',
  status: 'FAILED',
  requestedAt: '2026-12-02T09:01:00.000Z',
  startedAt: '2026-12-02T09:01:30.000Z',
  ...NOT_SCORED,
  completedAt: '2026-12-02T09:01:45.000Z',
  failure:
    'The inspection could not read the store. Try again in a few minutes.',
};

const summaryOf = ({
  id,
  keywordId,
  keyword,
  store,
  country,
  status,
  requestedAt,
  startedAt,
  completedAt,
  volume,
  difficulty100,
  opportunity,
  resultCount,
}: KeywordInspection): KeywordInspectionSummary => ({
  id,
  keywordId,
  keyword,
  store,
  country,
  status,
  requestedAt,
  startedAt,
  completedAt,
  volume,
  difficulty100,
  opportunity,
  resultCount,
});

export const KEYWORD_INSPECTION_EXAMPLES: KeywordInspectionExamples = {
  request: REQUEST,
  batchRequest: {
    items: [
      REQUEST,
      { keyword: 'idle', store: 'APP_STORE', country: 'us' },
      { keyword: 'oyun', store: 'GOOGLE_PLAY', country: 'tr' },
    ],
  },
  pending: PENDING,
  done: DONE,
  failed: FAILED,
  list: { items: [FAILED, PENDING, DONE].map(summaryOf) },
  batch: {
    items: [
      {
        ...PENDING,
        id: 'cm0ins0000000000000000005',
        keywordId: DONE.keywordId,
        keyword: DONE.keyword,
      },
      PENDING,
      {
        ...PENDING,
        id: 'cm0ins0000000000000000006',
        keywordId: FAILED.keywordId,
        keyword: FAILED.keyword,
        store: FAILED.store,
        country: FAILED.country,
      },
    ],
  },
};
