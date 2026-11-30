import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocale } from '../contexts/LocaleContext'

export function usePagination<T>(items: readonly T[], pageSize = 20, resetKey?: string | number) {
  const [page, setPage] = useState(1)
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
    pagedItems
  }
}

interface PaginationProps {
  page: number
  totalPages: number
  totalItems: number
  pageSize: number
  onPageChange: (nextPage: number) => void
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

export function Pagination({ page, totalPages, totalItems, pageSize, onPageChange }: PaginationProps) {
  const { locale } = useLocale()
  const isEs = locale.startsWith('es')

  if (totalPages <= 1) return null

  const start = (page - 1) * pageSize + 1
  const end = Math.min(totalItems, page * pageSize)
  const numbers = buildPageNumbers(page, totalPages)

  return (
    <nav className="pagination-bar" aria-label={isEs ? 'Paginación' : 'Pagination'}>
      <span className="pagination-bar__info">
        {start}–{end} {isEs ? 'de' : 'of'} {totalItems}
      </span>
      <div className="pagination-bar__controls">
        <button
          type="button"
          className="pagination-btn"
          onClick={() => onPageChange(Math.max(1, page - 1))}
          disabled={page <= 1}
          aria-label={isEs ? 'Página anterior' : 'Previous page'}
        >
          <ChevronLeft size={15} />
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
          <ChevronRight size={15} />
        </button>
      </div>
    </nav>
  )
}
