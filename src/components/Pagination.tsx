import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'

const DEFAULT_PAGE_SIZE_OPTIONS = [10, 15, 25, 50]

export function usePagination<T>(items: readonly T[], initialPageSize = 15, resetKey?: string | number) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(initialPageSize)
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize))

  useEffect(() => {
    setPage(1)
  }, [resetKey, pageSize])

  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const safePage = Math.min(page, totalPages)
  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * pageSize
    return items.slice(start, start + pageSize)
  }, [items, safePage, pageSize])

  return {
    page: safePage,
    setPage,
    totalPages,
    totalItems: items.length,
    pageSize,
    setPageSize,
    pagedItems
  }
}

interface PaginationProps {
  page: number
  totalPages: number
  totalItems: number
  pageSize: number
  onPageChange: (nextPage: number) => void
  onPageSizeChange?: (nextSize: number) => void
  pageSizeOptions?: number[]
}

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  const pages: Array<number | 'ellipsis'> = [1]
  const start = Math.max(2, current - 1)
  const end = Math.min(total - 1, current + 1)
  if (start > 2) pages.push('ellipsis')
  for (let p = start; p <= end; p += 1) pages.push(p)
  if (end < total - 1) pages.push('ellipsis')
  pages.push(total)
  return pages
}

export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS
}: PaginationProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  const showSizeControl = Boolean(onPageSizeChange && totalItems > Math.min(...pageSizeOptions))
  if (totalPages <= 1 && !showSizeControl) return null

  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1
  const end = Math.min(totalItems, page * pageSize)
  const numbers = buildPageNumbers(page, totalPages)
  const normalizedOptions = pageSizeOptions.includes(pageSize)
    ? pageSizeOptions
    : [...pageSizeOptions, pageSize].sort((a, b) => a - b)

  return (
    <nav className="pagination-bar" aria-label={isEs ? 'Paginación' : 'Pagination'}>
      <div className="pagination-bar__left">
        <span className="pagination-bar__info">
          <strong>
            {start}–{end}
          </strong>{' '}
          {isEs ? 'de' : 'of'} <strong>{totalItems}</strong>
        </span>
        {showSizeControl && onPageSizeChange ? (
          <label className="pagination-size-select">
            <span>{isEs ? 'Filas' : 'Rows'}</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              aria-label={isEs ? 'Filas por página' : 'Rows per page'}
            >
              {normalizedOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {totalPages > 1 ? (
        <div className="pagination-bar__controls">
          {totalPages > 5 ? (
            <button
              type="button"
              className="pagination-btn"
              onClick={() => onPageChange(1)}
              disabled={page <= 1}
              aria-label={isEs ? 'Primera página' : 'First page'}
              title={isEs ? 'Primera página' : 'First page'}
            >
              <ChevronsLeft size={14} />
            </button>
          ) : null}
          <button
            type="button"
            className="pagination-btn"
            onClick={() => onPageChange(Math.max(1, page - 1))}
            disabled={page <= 1}
            aria-label={isEs ? 'Página anterior' : 'Previous page'}
          >
            <ChevronLeft size={14} />
          </button>
          {numbers.map((item, index) =>
            item === 'ellipsis' ? (
              <span className="pagination-ellipsis" key={`e-${index}`}>
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                className={`pagination-btn ${item === page ? 'is-active' : ''}`}
                onClick={() => onPageChange(item)}
                aria-current={item === page ? 'page' : undefined}
              >
                {item}
              </button>
            )
          )}
          <button
            type="button"
            className="pagination-btn"
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
            disabled={page >= totalPages}
            aria-label={isEs ? 'Página siguiente' : 'Next page'}
          >
            <ChevronRight size={14} />
          </button>
          {totalPages > 5 ? (
            <button
              type="button"
              className="pagination-btn"
              onClick={() => onPageChange(totalPages)}
              disabled={page >= totalPages}
              aria-label={isEs ? 'Última página' : 'Last page'}
              title={isEs ? 'Última página' : 'Last page'}
            >
              <ChevronsRight size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
    </nav>
  )
}
