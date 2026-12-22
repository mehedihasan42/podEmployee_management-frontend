import { useEffect, useRef, useState } from 'react'
import { MdAdd, MdArrowDownward, MdArrowUpward, MdEdit, MdFilterList, MdSearch } from 'react-icons/md'
import { useParams } from 'react-router'
import api from '../apis/api'

/* -------------------------------------------------------------------------- */
/* API (Django REST Framework, app: performance)                              */
/* Uses the shared axios instance: Django base URL + JWT Bearer token         */
/* -------------------------------------------------------------------------- */

/** Turns a DRF error body into one readable line. */
function errorMessage(data) {
  if (!data) return ''
  if (typeof data === 'string') return data
  if (data.detail) return data.detail
  return Object.entries(data)
    .map(([field, errors]) => `${field}: ${[].concat(errors).join(' ')}`)
    .join(' • ')
}

/** Returns the response body, or throws an Error with `status` and a readable message. */
async function call(promise) {
  try {
    const response = await promise
    return response.data
  } catch (err) {
    if (err.name === 'CanceledError') {
      err.name = 'AbortError'
      throw err
    }
    const status = err.response?.status
    const error = new Error(
      errorMessage(err.response?.data) || (status ? `Request failed (${status})` : err.message),
    )
    error.status = status
    throw error
  }
}

const performanceApi = {
  getAssessment: (employeeId, { signal } = {}) =>
    call(api.get(`api/employees/${employeeId}/assessment/`, { signal })),

  createAssessment: (employeeId) =>
    call(api.post('api/assessments/', { employee_id: Number(employeeId) })),

  createResponsibility: (data) => call(api.post('api/responsibilities/', data)),

  updateResponsibility: (id, changes) => call(api.patch(`api/responsibilities/${id}/`, changes)),

  deleteResponsibility: (id) => call(api.delete(`api/responsibilities/${id}/`)),

  createCoreRole: (data) => call(api.post('api/core-roles/', data)),

  updateCoreRole: (id, changes) => call(api.patch(`api/core-roles/${id}/`, changes)),

  deleteCoreRole: (id) => call(api.delete(`api/core-roles/${id}/`)),
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

const PRIORITIES = ['High', 'Medium', 'Low']
const RATINGS = [5, 4, 3, 2, 1]
const PRIORITY_ORDER = { Low: 1, Medium: 2, High: 3 }

// [key, label, how to read the value from the assessment]
const EMPLOYEE_FIELDS = [
  ['name', 'Employee Name', (a) => a.employee.name],
  ['designation', 'Designation', (a) => a.employee.designation],
  ['department', 'Department', (a) => a.employee.department],
  ['reportingTo', 'Reporting To', (a) => a.employee.reporting_to],
  ['purpose', 'Assessment Purpose', (a) => a.purpose],
  ['period', 'Assessment Period', (a) => a.period],
]

const COLUMNS = [
  { key: 'number', label: 'Sl No.', width: 'w-20' },
  { key: 'area', label: 'Responsibility Area', width: 'w-44', filterable: true },
  { key: 'deliverables', label: 'Key Responsibilities / Deliverables' },
  { key: 'frequency', label: 'Frequency', width: 'w-40', filterable: true },
  { key: 'value', label: 'Management Value', width: 'w-44', filterable: true },
  { key: 'rating', label: 'Self Rating (1–5)', width: 'w-36', filterable: true },
  { key: 'priority', label: 'Priority', width: 'w-36', filterable: true },
]

const EMPTY_ITEM = {
  area: '',
  deliverables: '',
  frequency: '',
  value: '',
  rating: null,
  priority: 'Medium',
}

const NO_SORT = { key: null, dir: 'asc' }

// Suggested core role labels, offered in the core role form
const CORE_ROLE_LABELS = [
  'Primary Responsibility',
  'Additional Responsibility',
  'Technical Support',
  'Management Support',
]

const EMPTY_ROLE = { label: '', text: '' }

const toText = (value) => (value == null ? 'Not rated' : String(value))

function compare(a, b, key) {
  if (key === 'priority') return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority]
  if (key === 'number' || key === 'rating') return (a[key] ?? 0) - (b[key] ?? 0)
  return (a[key] ?? '').localeCompare(b[key] ?? '')
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function PerformancePage() {
  const { employeeId } = useParams()
  // The key gives every employee a fresh page state
  return <PerformanceReport key={employeeId} employeeId={employeeId} />
}

function PerformanceReport({ employeeId }) {
  const [status, setStatus] = useState('loading') // loading | ready | missing | error
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [assessment, setAssessment] = useState(null)
  const [items, setItems] = useState([])
  const [saveError, setSaveError] = useState('')

  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState({}) // e.g. { priority: ['High'] }
  const [sort, setSort] = useState(NO_SORT)
  const [editing, setEditing] = useState(null) // null = closed, otherwise the item in the form

  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const [roles, setRoles] = useState([])
  const [editingRole, setEditingRole] = useState(null) // null = closed, otherwise the role in the form

  function showAssessment(data) {
    const { responsibilities, core_roles: coreRoles, ...rest } = data
    setAssessment(rest)
    setItems(responsibilities)
    setRoles(coreRoles)
    setStatus('ready')
  }

  async function createAssessment() {
    setCreating(true)
    setCreateError('')
    try {
      showAssessment(await performanceApi.createAssessment(employeeId))
    } catch (error) {
      setCreateError(error.message)
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    setStatus('loading')
    performanceApi
      .getAssessment(employeeId, { signal: controller.signal })
      .then(showAssessment)
      .catch((error) => {
        if (error.name === 'AbortError') return
        if (error.status === 404) {
          setStatus('missing')
        } else {
          setLoadError(error.message)
          setStatus('error')
        }
      })
    return () => controller.abort()
  }, [employeeId, reloadKey])

  /* ----- Change data ----- */

  // Quick edits from the table (rating, priority): show the change at once, undo it if the save fails
  async function quickUpdate(id, changes) {
    const before = items.find((item) => item.id === id)
    setSaveError('')
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...changes } : item)))
    try {
      const saved = await performanceApi.updateResponsibility(id, changes)
      setItems((prev) => prev.map((item) => (item.id === id ? saved : item)))
    } catch (error) {
      setItems((prev) => prev.map((item) => (item.id === id ? before : item)))
      setSaveError(`Could not save “${before.area}”: ${error.message}`)
    }
  }

  // Changes from the form: wait for the server, the form shows any error
  async function updateItem(id, data) {
    const saved = await performanceApi.updateResponsibility(id, data)
    setItems((prev) => prev.map((item) => (item.id === id ? saved : item)))
  }

  async function addItem(data) {
    const saved = await performanceApi.createResponsibility({ ...data, assessment: assessment.id })
    setItems((prev) => [...prev, saved])
  }

  async function deleteItem(id) {
    await performanceApi.deleteResponsibility(id)
    setItems((prev) => prev.filter((item) => item.id !== id))
  }

  async function saveRole(id, data) {
    if (id) {
      const saved = await performanceApi.updateCoreRole(id, data)
      setRoles((prev) => prev.map((role) => (role.id === id ? saved : role)))
    } else {
      const order = roles.reduce((max, role) => Math.max(max, role.order + 1), 0)
      const saved = await performanceApi.createCoreRole({
        ...data,
        order,
        assessment: assessment.id,
      })
      setRoles((prev) => [...prev, saved])
    }
  }

  async function deleteRole(id) {
    await performanceApi.deleteCoreRole(id)
    setRoles((prev) => prev.filter((role) => role.id !== id))
  }

  /* ----- Loading states ----- */

  if (status === 'loading') {
    return (
      <div className="flex justify-center py-20" role="status">
        <span className="loading loading-spinner loading-lg" />
        <span className="sr-only">Loading assessment</span>
      </div>
    )
  }

  if (status === 'missing') {
    return (
      <div className="flex flex-col items-center gap-4 py-20 text-center">
        <p>This employee has no performance assessment yet.</p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={creating}
          onClick={createAssessment}
        >
          {creating ? <span className="loading loading-spinner loading-sm" /> : <MdAdd className="size-5" />}
          Create assessment
        </button>
        {createError && (
          <p role="alert" className="text-error">
            Could not create the assessment: {createError}
          </p>
        )}
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div role="alert" className="alert alert-error">
        <span>Could not load the assessment: {loadError}</span>
        <button type="button" className="btn btn-sm" onClick={() => setReloadKey((k) => k + 1)}>
          Try again
        </button>
      </div>
    )
  }

  /* ----- Search, filter, sort ----- */

  const numbered = items.map((item, index) => ({ ...item, number: index + 1 }))
  const query = search.trim().toLowerCase()
  const isFiltered = query !== '' || Object.values(selected).some((list) => list.length > 0)

  const rows = numbered.filter((item) => {
    const matchesSearch = [item.area, item.deliverables, item.value].some((v) =>
      (v ?? '').toLowerCase().includes(query),
    )
    const matchesFilters = Object.entries(selected).every(
      ([key, list]) => list.length === 0 || list.includes(toText(item[key])),
    )
    return matchesSearch && matchesFilters
  })
  if (sort.key) {
    rows.sort((a, b) => compare(a, b, sort.key) * (sort.dir === 'desc' ? -1 : 1))
  }

  const rated = rows.filter((row) => row.rating != null)
  const average = rated.length
    ? (rated.reduce((sum, row) => sum + row.rating, 0) / rated.length).toFixed(1)
    : '–'

  function toggleFilter(key, option) {
    setSelected((prev) => {
      const list = prev[key] ?? []
      const next = list.includes(option) ? list.filter((o) => o !== option) : [...list, option]
      return { ...prev, [key]: next }
    })
  }

  const filterProps = (column) => ({
    column,
    options: column.filterable
      ? [...new Set(numbered.map((item) => toText(item[column.key])))].sort()
      : [],
    selected: selected[column.key] ?? [],
    sortDir: sort.key === column.key ? sort.dir : null,
    onToggle: (option) => toggleFilter(column.key, option),
    onSort: (dir) => setSort({ key: column.key, dir }),
    onClear: () => {
      setSelected((prev) => ({ ...prev, [column.key]: [] }))
      if (sort.key === column.key) setSort(NO_SORT)
    },
  })

  return (
    <div className="w-full space-y-6 pb-10">
      <header className="text-center">
        <h1 className="bg-[#1F4E78] px-4 py-2 text-xl font-bold text-white uppercase">
          {assessment.title}
        </h1>
        {assessment.subtitle && <p className="px-4 pt-2 italic">{assessment.subtitle}</p>}
      </header>

      {/* Employee details */}
      <dl className="grid md:grid-cols-2">
        {EMPLOYEE_FIELDS.map(([key, label, getValue]) => (
          <div
            key={key}
            className="grid grid-cols-[10rem_1fr] border-b border-base-300 sm:grid-cols-[12rem_1fr]"
          >
            <dt className="bg-[#D9EAF5] px-2 py-1.5 font-bold text-slate-900">{label}</dt>
            <dd
              className={`px-2 py-1.5 ${key === 'name' || key === 'designation' ? 'font-bold' : ''}`}
            >
              {getValue(assessment) || '–'}
            </dd>
          </div>
        ))}
      </dl>

      {/* Core role */}
      <section aria-labelledby="core-role-heading">
        <div className="flex items-center justify-between bg-[#1F4E78] px-2 py-1 text-white">
          <h2 id="core-role-heading" className="font-bold uppercase">
            Core Role
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm text-white hover:bg-white hover:text-[#1F4E78]"
            onClick={() => setEditingRole(EMPTY_ROLE)}
          >
            <MdAdd className="size-5" /> Add core role
          </button>
        </div>
        {roles.length > 0 ? (
          <dl>
            {roles.map((role) => (
              <div
                key={role.id}
                className="grid border-b border-base-300 sm:grid-cols-[15rem_1fr_auto]"
              >
                <dt className="bg-base-200 px-2 py-2 font-bold">{role.label}</dt>
                <dd className="px-2 py-2 whitespace-pre-line">{role.text}</dd>
                <dd className="px-2 py-1">
                  <button
                    type="button"
                    className="btn btn-square btn-ghost btn-sm"
                    aria-label={`Edit ${role.label}`}
                    onClick={() => setEditingRole(role)}
                  >
                    <MdEdit className="size-4" />
                  </button>
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="border-b border-base-300 py-6 text-center">
            No core role yet. Add the employee’s primary and additional responsibilities.
          </p>
        )}
      </section>

      {/* Responsibilities */}
      <section aria-label="Responsibilities">
        {saveError && (
          <div role="alert" className="alert alert-error mb-3">
            <span>{saveError}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSaveError('')}>
              Dismiss
            </button>
          </div>
        )}

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="input flex w-full items-center gap-2 sm:w-72">
            <MdSearch className="size-5 shrink-0" />
            <input
              type="search"
              className="grow"
              placeholder="Search responsibilities"
              aria-label="Search responsibilities"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {isFiltered && (
            <>
              <span role="status">
                Showing {rows.length} of {items.length}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setSearch('')
                  setSelected({})
                }}
              >
                Clear filters
              </button>
            </>
          )}
          <button
            type="button"
            className="btn btn-primary sm:ml-auto"
            onClick={() => setEditing(EMPTY_ITEM)}
          >
            <MdAdd className="size-5" /> Add responsibility
          </button>
        </div>

        {/* Large screens: table */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="table min-w-[64rem] table-fixed text-base">
            <thead className="bg-[#1F4E78] text-base text-white">
              <tr>
                {COLUMNS.map((column) => (
                  <th
                    key={column.key}
                    scope="col"
                    className={`px-2 py-1 font-bold ${column.width ?? ''}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="leading-tight whitespace-normal">{column.label}</span>
                      <ColumnFilter {...filterProps(column)} />
                    </div>
                  </th>
                ))}
                <th scope="col" className="w-12">
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id} className="border-b border-base-300 [&>td]:px-2 [&>td]:align-top">
                  <td className="text-center">{item.number}</td>
                  <td>{item.area}</td>
                  <td>{item.deliverables}</td>
                  <td>{item.frequency}</td>
                  <td>{item.value}</td>
                  <td>
                    <RatingSelect item={item} onUpdate={quickUpdate} />
                  </td>
                  <td>
                    <PrioritySelect item={item} onUpdate={quickUpdate} />
                  </td>
                  <td>
                    <EditButton item={item} onClick={() => setEditing(item)} />
                  </td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="text-base">
                <tr className="bg-[#D9EAF5] font-bold text-slate-900">
                  <td colSpan={5} className="px-2 text-right">
                    Average self rating
                  </td>
                  <td colSpan={3} className="px-2">
                    {average} / 5
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Small screens: list */}
        <div className="lg:hidden">
          <div className="mb-3 flex flex-wrap gap-2">
            {COLUMNS.filter((c) => ['frequency', 'rating', 'priority'].includes(c.key)).map(
              (column) => (
                <ColumnFilter key={column.key} {...filterProps(column)} showLabel />
              ),
            )}
          </div>
          <ul className="border-t-4 border-[#1F4E78]">
            {rows.map((item) => (
              <li key={item.id} className="space-y-2 border-b border-base-300 py-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-bold">
                    {item.number}. {item.area}
                  </h3>
                  <EditButton item={item} onClick={() => setEditing(item)} />
                </div>
                <p>{item.deliverables}</p>
                <p>
                  {item.frequency} | {item.value}
                </p>
                <div className="flex flex-wrap gap-4">
                  <span className="flex items-center gap-2">
                    Self rating <RatingSelect item={item} onUpdate={quickUpdate} />
                  </span>
                  <span className="flex items-center gap-2">
                    Priority <PrioritySelect item={item} onUpdate={quickUpdate} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
          {rows.length > 0 && (
            <p className="bg-[#D9EAF5] p-3 font-bold text-slate-900">
              Average self rating: {average} / 5
            </p>
          )}
        </div>

        {rows.length === 0 && (
          <p className="border-b border-base-300 py-10 text-center">
            {items.length === 0
              ? 'No responsibilities yet. Add the first one.'
              : 'No responsibilities match these filters.'}
          </p>
        )}
      </section>

      {editing && (
        <ResponsibilityModal
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(data) => (editing.id ? updateItem(editing.id, data) : addItem(data))}
          onDelete={() => deleteItem(editing.id)}
        />
      )}

      {editingRole && (
        <CoreRoleModal
          role={editingRole}
          usedLabels={roles.map((role) => role.label)}
          onClose={() => setEditingRole(null)}
          onSave={(data) => saveRole(editingRole.id, data)}
          onDelete={() => deleteRole(editingRole.id)}
        />
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Small components                                                           */
/* -------------------------------------------------------------------------- */

function RatingSelect({ item, onUpdate }) {
  return (
    <select
      className="select select-sm w-16 text-base"
      aria-label={`Self rating for ${item.area}`}
      value={item.rating ?? ''}
      onChange={(e) =>
        onUpdate(item.id, { rating: e.target.value ? Number(e.target.value) : null })
      }
    >
      <option value="">–</option>
      {RATINGS.map((n) => (
        <option key={n}>{n}</option>
      ))}
    </select>
  )
}

function PrioritySelect({ item, onUpdate }) {
  return (
    <select
      className="select select-sm w-28 text-base"
      aria-label={`Priority for ${item.area}`}
      value={item.priority}
      onChange={(e) => onUpdate(item.id, { priority: e.target.value })}
    >
      {PRIORITIES.map((p) => (
        <option key={p}>{p}</option>
      ))}
    </select>
  )
}

function EditButton({ item, onClick }) {
  return (
    <button
      type="button"
      className="btn btn-square btn-ghost btn-sm"
      aria-label={`Edit ${item.area}`}
      onClick={onClick}
    >
      <MdEdit className="size-4" />
    </button>
  )
}

/** Sort and filter menu of one column. It is a popover, so the table cannot cut it off. */
function ColumnFilter({
  column,
  options,
  selected,
  sortDir,
  onToggle,
  onSort,
  onClear,
  showLabel = false,
}) {
  const menuRef = useRef(null)
  const isActive = selected.length > 0 || sortDir !== null

  // The menu has a fixed position, so close it when the page scrolls
  useEffect(() => {
    const closeOnScroll = (event) => {
      const menu = menuRef.current
      if (menu?.matches(':popover-open') && !menu.contains(event.target)) menu.hidePopover()
    }
    window.addEventListener('scroll', closeOnScroll, true)
    return () => window.removeEventListener('scroll', closeOnScroll, true)
  }, [])

  function placeMenu(event) {
    const button = event.currentTarget.getBoundingClientRect()
    const menuWidth = 240
    const left = Math.min(button.left, document.documentElement.clientWidth - menuWidth - 8)
    menuRef.current.style.top = `${button.bottom + 4}px`
    menuRef.current.style.left = `${Math.max(8, left)}px`
  }

  let buttonStyle = 'btn-square btn-ghost text-white hover:bg-white hover:text-[#1F4E78]'
  if (showLabel) buttonStyle = ''
  if (isActive) buttonStyle = `${showLabel ? '' : 'btn-square'} bg-[#D9EAF5] text-[#1F4E78]`

  return (
    <>
      <button
        type="button"
        className={`btn btn-sm ${buttonStyle}`}
        aria-label={`Sort or filter ${column.label}${isActive ? ' (active)' : ''}`}
        onClick={(event) => {
          placeMenu(event)
          menuRef.current.togglePopover()
        }}
      >
        {showLabel && column.label}
        <MdFilterList className="size-5" />
      </button>

      <div
        ref={menuRef}
        popover="auto"
        style={{ position: 'fixed', right: 'auto', bottom: 'auto', margin: 0, width: 240 }}
        className="rounded-lg border border-base-300 bg-base-100 p-2 text-left font-normal whitespace-normal text-base-content shadow-lg"
      >
        {[
          ['asc', 'Sort ascending', MdArrowUpward],
          ['desc', 'Sort descending', MdArrowDownward],
        ].map(([dir, label, Icon]) => (
          <button
            key={dir}
            type="button"
            aria-pressed={sortDir === dir}
            className={`btn btn-sm flex w-full justify-start ${sortDir === dir ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => onSort(dir)}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}

        {options.length > 0 && (
          <div className="mt-2 max-h-56 overflow-y-auto border-t border-base-300 pt-2">
            {options.map((option) => (
              <label
                key={option}
                className="flex cursor-pointer items-center gap-2 rounded px-3 py-1.5 hover:bg-base-200"
              >
                <input
                  type="checkbox"
                  className="checkbox checkbox-primary checkbox-sm"
                  checked={selected.includes(option)}
                  onChange={() => onToggle(option)}
                />
                {option}
              </label>
            ))}
          </div>
        )}

        {isActive && (
          <button type="button" className="btn btn-sm mt-2 w-full" onClick={onClear}>
            Clear {column.label}
          </button>
        )}
      </div>
    </>
  )
}

function Field({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block font-bold">{label}</span>
      {children}
    </label>
  )
}

// The pattern rejects text that is only spaces
const REQUIRED = { required: true, pattern: '.*\\S.*' }

/**
 * Modal form shared by the responsibility and core role forms.
 * `getData(form)` turns the submitted FormData entries into the object to save.
 * The dialog stays open with the error when saving or deleting fails.
 */
function FormDialog({ title, submitLabel, isEdit, getData, onClose, onSave, onDelete, children }) {
  const dialogRef = useRef(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!dialogRef.current.open) dialogRef.current.showModal()
  }, [])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
      onClose()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  function handleSubmit(event) {
    event.preventDefault()
    const form = Object.fromEntries(new FormData(event.currentTarget))
    run(() => onSave(getData(form)))
  }

  function handleDelete() {
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    run(onDelete)
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby="modal-title"
      onClose={onClose}
      onCancel={(event) => busy && event.preventDefault()}
    >
      <div className="modal-box max-w-xl">
        <h2 id="modal-title" className="mb-4 text-xl font-bold">
          {title}
        </h2>

        <form onSubmit={handleSubmit} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            {children}
          </fieldset>

          {error && (
            <p role="alert" className="text-error">
              {error}
            </p>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            {isEdit && (
              <button
                type="button"
                className={`btn btn-error mr-auto ${confirmDelete ? '' : 'btn-outline'}`}
                disabled={busy}
                onClick={handleDelete}
              >
                {confirmDelete ? 'Confirm delete' : 'Delete'}
              </button>
            )}
            <button type="button" className="btn" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy && <span className="loading loading-spinner loading-sm" />}
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}

/** Add form when the item has no id, edit form when it has one. */
function ResponsibilityModal({ item, onClose, onSave, onDelete }) {
  const isEdit = Boolean(item.id)
  return (
    <FormDialog
      title={isEdit ? 'Edit responsibility' : 'Add responsibility'}
      submitLabel={isEdit ? 'Save changes' : 'Add responsibility'}
      isEdit={isEdit}
      getData={(form) => ({
        area: form.area.trim(),
        deliverables: form.deliverables.trim(),
        frequency: form.frequency.trim(),
        value: form.value.trim(),
        rating: form.rating ? Number(form.rating) : null,
        priority: form.priority,
      })}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
    >
      <Field label="Responsibility area">
        <input name="area" className="input w-full" defaultValue={item.area} {...REQUIRED} />
      </Field>
      <Field label="Key responsibilities / deliverables">
        <textarea
          name="deliverables"
          rows={4}
          className="textarea w-full"
          defaultValue={item.deliverables}
          required
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Frequency">
          <input
            name="frequency"
            className="input w-full"
            placeholder="Daily / Monthly"
            defaultValue={item.frequency}
            {...REQUIRED}
          />
        </Field>
        <Field label="Management value">
          <input
            name="value"
            className="input w-full"
            placeholder="Cost control"
            defaultValue={item.value}
            {...REQUIRED}
          />
        </Field>
        <Field label="Self rating (1–5)">
          <select name="rating" className="select w-full" defaultValue={item.rating ?? ''}>
            <option value="">Not rated</option>
            {RATINGS.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select name="priority" className="select w-full" defaultValue={item.priority}>
            {PRIORITIES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
      </div>
    </FormDialog>
  )
}

/** Add or edit one core role row, e.g. "Primary Responsibility". */
function CoreRoleModal({ role, usedLabels, onClose, onSave, onDelete }) {
  const isEdit = Boolean(role.id)
  // Suggest the standard labels that this assessment does not have yet
  const suggestions = CORE_ROLE_LABELS.filter(
    (label) => label === role.label || !usedLabels.includes(label),
  )
  return (
    <FormDialog
      title={isEdit ? 'Edit core role' : 'Add core role'}
      submitLabel={isEdit ? 'Save changes' : 'Add core role'}
      isEdit={isEdit}
      getData={(form) => ({ label: form.label.trim(), text: form.text.trim() })}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
    >
      <Field label="Label">
        <input
          name="label"
          className="input w-full"
          list="core-role-labels"
          placeholder="Primary Responsibility"
          maxLength={150}
          defaultValue={role.label}
          {...REQUIRED}
        />
        <datalist id="core-role-labels">
          {suggestions.map((label) => (
            <option key={label} value={label} />
          ))}
        </datalist>
      </Field>
      <Field label="Description">
        <textarea
          name="text"
          rows={3}
          className="textarea w-full"
          placeholder="End-to-end accounting and financial operations as the sole Accounts Officer."
          defaultValue={role.text}
          required
        />
      </Field>
    </FormDialog>
  )
}
