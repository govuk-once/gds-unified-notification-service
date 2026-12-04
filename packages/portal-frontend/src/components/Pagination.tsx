// Wraps the real govuk-pagination component (https://design-system.service.gov.uk/components/pagination/),
// built from this API's limit/offset response shape (see docs/portal/openapi.yml's Paginated* schemas).
// Matches the wireframes' numbered "1 2 3 … 65 Next >" pattern.
// Note: uses text "‹ Previous" / "Next ›" rather than govuk-frontend's decorative chevron SVGs,
// which aren't reproduced here from memory — swap in the real icons from the design system docs
// when this is wired up for real.
import { Fragment } from 'preact';

export interface PaginationProps {
  totalCount: number;
  limit: number;
  offset: number;
  /** Builds the href for a given 1-indexed page number — callers control the query-string shape. */
  buildHref: (page: number) => string;
}

const MAX_NUMBERED_ITEMS = 7;

export const Pagination = ({ totalCount, limit, offset, buildHref }: PaginationProps) => {
  const totalPages = Math.max(Math.ceil(totalCount / limit), 1);
  const currentPage = Math.floor(offset / limit) + 1;
  if (totalPages <= 1) return null;

  // Always show first, last, current and its neighbours; collapse the rest behind an ellipsis.
  const pages = new Set<number>([1, totalPages, currentPage, currentPage - 1, currentPage + 1]);
  if (pages.size > MAX_NUMBERED_ITEMS) {
    pages.delete(currentPage - 1);
    pages.delete(currentPage + 1);
  }
  const sortedPages = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);

  return (
    <nav class="govuk-pagination" aria-label="Pagination">
      {currentPage > 1 && (
        <div class="govuk-pagination__prev">
          <a class="govuk-link govuk-pagination__link" href={buildHref(currentPage - 1)} rel="prev">
            <span class="govuk-pagination__link-title">
              {'‹ Previous'}
              <span class="govuk-visually-hidden"> page</span>
            </span>
          </a>
        </div>
      )}
      <ul class="govuk-pagination__list">
        {sortedPages.map((page, i) => {
          const prevShown = sortedPages[i - 1];
          const needsEllipsis = i > 0 && prevShown !== undefined && page - prevShown > 1;
          return (
            <Fragment key={page}>
              {needsEllipsis && (
                <li class="govuk-pagination__item govuk-pagination__item--ellipses">{'…'}</li>
              )}
              <li class={`govuk-pagination__item${page === currentPage ? ' govuk-pagination__item--current' : ''}`}>
                <a
                  class="govuk-link govuk-pagination__link"
                  href={buildHref(page)}
                  aria-label={`Page ${page}`}
                  aria-current={page === currentPage ? 'page' : undefined}
                >
                  {page}
                </a>
              </li>
            </Fragment>
          );
        })}
      </ul>
      {currentPage < totalPages && (
        <div class="govuk-pagination__next">
          <a class="govuk-link govuk-pagination__link" href={buildHref(currentPage + 1)} rel="next">
            <span class="govuk-pagination__link-title">
              {'Next ›'}
              <span class="govuk-visually-hidden"> page</span>
            </span>
          </a>
        </div>
      )}
    </nav>
  );
};
