import { AscError } from './asc-errors';
import {
  createdResource,
  type AscRequester,
  type IncludedResource,
  type Resource,
} from './asc-requester';

export const ASC_REVIEW_FIELDS =
  'rating,title,body,reviewerNickname,createdDate,territory';
export const ASC_REVIEW_WITH_RESPONSE_FIELDS = `${ASC_REVIEW_FIELDS},response`;
const ASC_RESPONSE_FIELDS = 'responseBody,lastModifiedDate,state';
const RESPONSE_TYPE = 'customerReviewResponses';
const REVIEW_PAGE_SIZE = 200;
const MISSING = 404;

export interface AscCustomerReview {
  id: string;
  rating: number;
  title: string | null;
  body: string;
  reviewerNickname: string | null;
  createdDate: string;
  territory: string;
}

export type AscResponseState = 'PENDING_PUBLISH' | 'PUBLISHED';

export interface AscReviewResponse {
  id: string;
  state: AscResponseState;
  lastModifiedDate: string;
}

export interface ReviewListQuery {
  territory: string | null;
  rating?: number;
  until: string | null;
  maxPages: number;
}

export interface AscStoreReply {
  id: string;
  body: string;
  lastModifiedDate: string;
  state: AscResponseState;
}

export interface AscReviewWithResponse extends AscCustomerReview {
  response: AscStoreReply | null;
}

type ReviewAttributes = Partial<Omit<AscCustomerReview, 'id'>>;
type ResponseAttributes = Partial<Omit<AscReviewResponse, 'id'>>;

const toCustomerReview = ({
  id,
  attributes,
}: Resource<ReviewAttributes>): AscCustomerReview => ({
  id,
  rating: attributes?.rating ?? 0,
  title: attributes?.title ?? null,
  body: attributes?.body ?? '',
  reviewerNickname: attributes?.reviewerNickname ?? null,
  createdDate: attributes?.createdDate ?? '',
  territory: attributes?.territory ?? '',
});

const listPath = (
  appId: string,
  { territory, rating }: ReviewListQuery,
  withResponses = false,
): string =>
  [
    `/v1/apps/${encodeURIComponent(appId)}/customerReviews?`,
    territory === null
      ? ''
      : `filter[territory]=${encodeURIComponent(territory)}&`,
    rating === undefined ? '' : `filter[rating]=${rating}&`,
    `sort=-createdDate&limit=${REVIEW_PAGE_SIZE}&fields[customerReviews]=`,
    withResponses
      ? `${ASC_REVIEW_WITH_RESPONSE_FIELDS}&include=response&fields[${RESPONSE_TYPE}]=${ASC_RESPONSE_FIELDS}`
      : ASC_REVIEW_FIELDS,
  ].join('');

const toStoreReply = ({ id, attributes }: IncludedResource): AscStoreReply => ({
  id,
  body:
    typeof attributes?.responseBody === 'string' ? attributes.responseBody : '',
  lastModifiedDate:
    typeof attributes?.lastModifiedDate === 'string'
      ? attributes.lastModifiedDate
      : '',
  state: attributes?.state === 'PUBLISHED' ? 'PUBLISHED' : 'PENDING_PUBLISH',
});

function storeRepliesById(
  included: IncludedResource[],
): Map<string, AscStoreReply> {
  return new Map(
    included
      .filter((resource) => resource.type === RESPONSE_TYPE)
      .map((resource) => [resource.id, toStoreReply(resource)]),
  );
}

const withResponseFrom =
  (replies: Map<string, AscStoreReply>) =>
  (resource: Resource<ReviewAttributes>): AscReviewWithResponse => {
    const responseId = resource.relationships?.response?.data?.id;
    return {
      ...toCustomerReview(resource),
      response: responseId ? (replies.get(responseId) ?? null) : null,
    };
  };

/**
 * The single-review read decides whether anything is sent, so it fails
 * closed: a reply whose resource was not included still counts as a reply, and
 * an answer without the response relationship is not read at all.
 */
function liveReview({
  data,
  included,
}: {
  data: Resource<ReviewAttributes>;
  included: IncludedResource[];
}): AscReviewWithResponse {
  const relationship = data.relationships?.response;
  if (!relationship || relationship.data === undefined) {
    throw new AscError(
      'App Store Connect answered a review without its response relationship',
      502,
      null,
    );
  }
  const responseId = relationship.data?.id;
  const replies = storeRepliesById(included);
  return {
    ...toCustomerReview(data),
    response: responseId
      ? (replies.get(responseId) ?? {
          id: responseId,
          body: '',
          lastModifiedDate: '',
          state: 'PENDING_PUBLISH',
        })
      : null,
  };
}

const olderThan = (
  review: AscCustomerReview | undefined,
  until: string | null,
): boolean =>
  until !== null &&
  review !== undefined &&
  Date.parse(review.createdDate) < Date.parse(until);

export class AscReviewsApi {
  constructor(private readonly requester: AscRequester) {}

  async customerReviews(
    appId: string,
    query: ReviewListQuery,
  ): Promise<AscCustomerReview[]> {
    const reviews: AscCustomerReview[] = [];
    let pages = 0;
    for await (const page of this.requester.pages<ReviewAttributes>(
      listPath(appId, query),
    )) {
      reviews.push(...page.map(toCustomerReview));
      pages += 1;
      if (pages >= query.maxPages || olderThan(reviews.at(-1), query.until)) {
        break;
      }
    }
    return reviews;
  }

  async customerReviewsWithResponses(
    appId: string,
    query: ReviewListQuery,
  ): Promise<AscReviewWithResponse[]> {
    const reviews: AscReviewWithResponse[] = [];
    let pages = 0;
    for await (const document of this.requester.documents<ReviewAttributes>(
      listPath(appId, query, true),
    )) {
      reviews.push(
        ...document.data.map(
          withResponseFrom(storeRepliesById(document.included)),
        ),
      );
      pages += 1;
      if (pages >= query.maxPages || olderThan(reviews.at(-1), query.until)) {
        break;
      }
    }
    return reviews;
  }

  async customerReview(reviewId: string): Promise<AscReviewWithResponse> {
    return liveReview(
      await this.requester.document<ReviewAttributes>(
        `/v1/customerReviews/${encodeURIComponent(reviewId)}?include=response`,
      ),
    );
  }

  async respond(reviewId: string, text: string): Promise<AscReviewResponse> {
    const response = await this.requester.send(
      {
        method: 'POST',
        path: '/v1/customerReviewResponses',
        body: {
          data: {
            type: 'customerReviewResponses',
            attributes: { responseBody: text },
            relationships: {
              review: { data: { type: 'customerReviews', id: reviewId } },
            },
          },
        },
      },
      false,
    );
    const created = createdResource<ResponseAttributes>(response);
    return {
      id: created.id,
      state: created.attributes?.state ?? 'PENDING_PUBLISH',
      lastModifiedDate: created.attributes?.lastModifiedDate ?? '',
    };
  }

  async deleteResponse(responseId: string): Promise<void> {
    try {
      await this.requester.send(
        {
          method: 'DELETE',
          path: `/v1/customerReviewResponses/${encodeURIComponent(responseId)}`,
        },
        false,
      );
    } catch (error) {
      if (!(error instanceof AscError && error.status === MISSING)) throw error;
    }
  }
}
