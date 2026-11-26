import { useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { clsx } from 'clsx';

export function DataTable<T>({
  columns,
  data,
  dense,
}: {
  columns: ColumnDef<T, any>[];
  data: T[];
  dense?: boolean;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="overflow-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-panel-2 sticky top-0 z-10">
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const align = (header.column.columnDef.meta as any)?.align ?? 'left';
                return (
                  <th
                    key={header.id}
                    onClick={header.column.getToggleSortingHandler()}
                    className={clsx(
                      'px-3 py-2.5 font-medium text-muted whitespace-nowrap select-none',
                      header.column.getCanSort() && 'cursor-pointer hover:text-soft',
                      align === 'right' ? 'text-right' : 'text-left',
                    )}
                  >
                    <span className={clsx('inline-flex items-center gap-1', align === 'right' && 'flex-row-reverse')}>
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      {header.column.getCanSort() &&
                        (sorted === 'asc' ? (
                          <ArrowUp size={12} />
                        ) : sorted === 'desc' ? (
                          <ArrowDown size={12} />
                        ) : (
                          <ChevronsUpDown size={12} className="opacity-40" />
                        ))}
                    </span>
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id} className="border-t border-border/60 hover:bg-panel-2/50">
              {row.getVisibleCells().map((cell) => {
                const align = (cell.column.columnDef.meta as any)?.align ?? 'left';
                return (
                  <td
                    key={cell.id}
                    className={clsx(
                      'px-3 whitespace-nowrap tabular-nums',
                      dense ? 'py-1.5' : 'py-2.5',
                      align === 'right' ? 'text-right' : 'text-left',
                    )}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                );
              })}
            </tr>
          ))}
          {data.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-10 text-center text-muted">
                Sem dados.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
