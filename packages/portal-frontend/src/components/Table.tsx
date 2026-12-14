// Wraps the real govuk-table component (https://design-system.service.gov.uk/components/table/).
// Bottom-only row borders and header styling come from govuk-frontend.min.css — nothing to
// reimplement here, unlike the wireframes' hand-rolled table border fixes earlier in this project.
import type { ComponentChildren } from 'preact';

export interface TableColumn<T> {
  key: string;
  label: string;
  numeric?: boolean;
  render: (row: T) => ComponentChildren;
}

export interface TableProps<T> {
  caption?: string;
  columns: TableColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
}

export const Table = <T,>({ caption, columns, rows, getRowKey }: TableProps<T>) => (
  <table class="govuk-table">
    {caption && <caption class="govuk-table__caption govuk-table__caption--m">{caption}</caption>}
    <thead class="govuk-table__head">
      <tr class="govuk-table__row">
        {columns.map((col) => (
          <th
            scope="col"
            class={`govuk-table__header${col.numeric ? ' govuk-table__header--numeric' : ''}`}
            key={col.key}
          >
            {col.label}
          </th>
        ))}
      </tr>
    </thead>
    <tbody class="govuk-table__body">
      {rows.map((row) => (
        <tr class="govuk-table__row" key={getRowKey(row)}>
          {columns.map((col) => (
            <td class={`govuk-table__cell${col.numeric ? ' govuk-table__cell--numeric' : ''}`} key={col.key}>
              {col.render(row)}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);
