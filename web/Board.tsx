import { Alert, Anchor, Badge, Button, Group, Mark, Paper, SegmentedControl, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core'
import { useCallback, useMemo, useRef, useState } from 'react'
import type { SheetMember, SheetsClient } from '../src/background/sheets'
import { CandidatesField, candidateName } from '../src/CandidatesField'
import { type CallingRule, callingName } from '../src/lcr/callingRules'
import { HolderStatusField, VACANT_COLOR } from '../src/HolderStatusField'
import { useAutoRefresh } from '../src/useAutoRefresh'
import { ShareLinkButton } from '../src/ShareLinkButton'
import { type Candidate, type Consideration, HOLDER_STATUS_COLORS, tracking } from '../src/shared/consideration'
import { message } from '../src/shared/errors'
import { spreadsheetUrl } from '../src/shared/spreadsheet'
import { type CallingInfo, useConsiderations } from '../src/useConsiderations'
import { useMemberOptions } from '../src/useMemberOptions'
import { OrganizationPicker } from './OrganizationPicker'
import { byOrganization, UNGROUPED } from './organizations'

/** What the page needs from Google Sheets, so it can be tested without Google */
export type WebApi = Pick<SheetsClient, 'loadRows' | 'loadMembers' | 'loadRules' | 'save'>

const NO_CANDIDATES: Candidate[] = []

type Show = 'all' | 'considering' | 'vacant'

/** How wide each organization's column is at full size, in px */
const COLUMN_WIDTH = 300
/** Space between columns, in px */
const COLUMN_GAP = 16
/** Most callings in a column; an organization with more shown gets more columns, so it isn't far longer than the rest */
const PER_COLUMN = 10
/** How far the board can be zoomed out, in %, to see more of it at once */
const ZOOMS = ['100', '75', '50', '25']

export interface BoardProps {
  api: WebApi
  spreadsheetId: string
  rows: Consideration[]
  members: SheetMember[]
  /** what each calling requires, by name, to list only members who can hold it */
  rules: Map<string, CallingRule>
  /** this page's address, to share links to it */
  pageUrl: string
  /** Makes sure there's a Google token, signing in if needed; call it from a tap */
  ensureSignedIn: () => Promise<void>
  /** Whether there's a Google token, so a refresh needn't sign in */
  isSignedIn: () => boolean
}

/** Every calling in the sheet, with who is being considered for each, saving edits to the sheet */
export function Board({ api, spreadsheetId, rows: initialRows, members: initialMembers, rules: initialRules, pageUrl, ensureSignedIn, isSignedIn }: BoardProps) {
  const [callings, setCallings] = useState<CallingInfo[]>(initialRows)
  const [members, setMembers] = useState(initialMembers)
  const [rules, setRules] = useState(initialRules)
  const [search, setSearch] = useState('')
  const [show, setShow] = useState<Show>('all')
  const [zoom, setZoom] = useState('100')
  /** the column names above the board, scrolled sideways along with it */
  const columnNames = useRef<HTMLDivElement>(null)
  /** organizations taken out of view; any not in it, including new ones, are shown */
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const [refreshing, setRefreshing] = useState(false)

  const initial = useMemo(() => Object.fromEntries(initialRows.map(r => [r.key, tracking(r)])), [initialRows])
  const save = useCallback((consideration: Consideration) => api.save(spreadsheetId, consideration), [api, spreadsheetId])
  const considerations = useConsiderations(initial, save)
  const { values, change, changeHolderStatus, flush, settle, retry, replace, saving, unsaved, error, setError } = considerations

  const { options, byCalling, names, held, pick, unpick } = useMemberOptions(members, rules, callings, considerations, document)

  const refresh = async () => {
    setRefreshing(true)
    try {
      await ensureSignedIn()
      // let saves land first, or the load shows the sheet without them
      await settle()
      const [rows, fresh, freshRules] = await Promise.all([api.loadRows(spreadsheetId), api.loadMembers(spreadsheetId), api.loadRules(spreadsheetId)])
      setCallings(rows)
      setMembers(fresh)
      setRules(freshRules)
      replace(Object.fromEntries(rows.map(r => [r.key, tracking(r)])))
      setError(undefined)
    }
    catch (e) {
      setError(`Couldn't refresh: ${message(e)}`)
    }
    finally {
      setRefreshing(false)
    }
  }

  // signing in opens a popup, which browsers block without a tap, so a timed refresh waits for one
  useAutoRefresh(document, () => {
    if (!refreshing && isSignedIn()) void refresh()
  })

  const saveAgain = async () => {
    try {
      await ensureSignedIn()
      retry()
    }
    catch (e) {
      setError(`Not saved: ${message(e)}`)
    }
  }

  const holderName = (member: string) => member ? names.get(member) ?? 'Someone not on the member list' : undefined

  const organizations = useMemo(() => byOrganization(callings), [callings])
  const organizationNames = useMemo(() => organizations.map(o => o.name), [organizations])

  const query = search.trim().toLowerCase()
  const matches = ({ key, calling, member, organization: headings = [] }: CallingInfo) => {
    const { candidates = NO_CANDIDATES, holderStatus = '' } = values[key] ?? {}
    if (show === 'considering' && !candidates.length) return false
    if (show === 'vacant' && member) return false
    if (!query) return true
    const text = [calling, ...headings, holderName(member) ?? 'vacant', holderStatus, ...candidates.flatMap(c => [candidateName(c.id, names, false), c.status ?? '', c.notes])]
    return text.some(t => t.toLowerCase().includes(query))
  }
  const shown = organizations
    .filter(o => !hidden.has(o.name))
    .map(o => ({ ...o, groups: o.groups.map(g => ({ ...g, rows: g.rows.filter(matches) })).filter(g => g.rows.length) }))
    .filter(o => o.groups.length)
    .map(o => ({ ...o, columns: Math.ceil(o.groups.reduce((n, g) => n + g.rows.length, 0) / PER_COLUMN) }))
  const widthOf = (columns: number) => columns * COLUMN_WIDTH + (columns - 1) * COLUMN_GAP

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" gap="xs">
        <Text size="sm" c="dimmed">
          {`${String(callings.length)} ${callings.length === 1 ? 'calling' : 'callings'} in `}
          <Anchor href={spreadsheetUrl(spreadsheetId)} target="_blank" rel="noreferrer">the shared sheet</Anchor>
          {' · '}
          {saving ? 'Saving…' : unsaved ? `${String(unsaved)} not saved` : 'All changes saved'}
        </Text>
        <Group gap="xs">
          <ShareLinkButton size="sm" pageUrl={pageUrl} spreadsheetId={spreadsheetId} />
          <Button size="sm" variant="default" loading={refreshing} onClick={() => void refresh()}>Refresh</Button>
        </Group>
      </Group>

      {error && (
        <Alert color="red" p="sm">
          <Group justify="space-between" gap="xs">
            <Text size="sm">{error}</Text>
            {unsaved > 0 && <Button size="xs" color="red" onClick={() => void saveAgain()}>Save again</Button>}
          </Group>
        </Alert>
      )}
      {!members.length && (
        <Alert color="yellow" p="sm">
          No member names in the sheet yet. Someone with the extension needs to open it on LCR&apos;s Organizations page once to copy them.
        </Alert>
      )}
      {!callings.length && (
        <Alert color="yellow" p="sm">
          No callings in the sheet yet. Someone with the extension needs to press Sync all callings on LCR&apos;s Organizations page.
        </Alert>
      )}

      {/* stays at the top while scrolling down the board, so it's clear which column is which */}
      <Stack gap="xs" pos="sticky" top={0} py="xs" bg="var(--mantine-color-body)" style={{ zIndex: 2 }}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" verticalSpacing="xs">
          <TextInput
            type="search"
            size="md"
            placeholder="Search callings, names, statuses and notes"
            aria-label="Search"
            value={search}
            onChange={(event) => {
              setSearch(event.currentTarget.value)
            }}
          />
          <OrganizationPicker organizations={organizationNames} hidden={hidden} onChange={setHidden} />
        </SimpleGrid>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs" verticalSpacing="xs">
          <SegmentedControl
            fullWidth
            value={show}
            onChange={(value) => {
              setShow(value)
            }}
            data={[
              { value: 'all', label: 'All' },
              { value: 'considering', label: 'Considering' },
              { value: 'vacant', label: 'Vacant' },
            ]}
          />
          <SegmentedControl
            fullWidth
            aria-label="Zoom"
            value={zoom}
            onChange={setZoom}
            data={ZOOMS.map(z => ({ value: z, label: `${z}%` }))}
          />
        </SimpleGrid>
        <div ref={columnNames} style={{ overflowX: 'hidden' }}>
          <Group align="flex-end" wrap="nowrap" gap={COLUMN_GAP} w="max-content" style={{ zoom: Number(zoom) / 100 }}>
            {shown.map(({ name, columns }) => <Title key={name} order={2} size="h3" w={widthOf(columns)}>{name}</Title>)}
          </Group>
        </div>
      </Stack>

      {/* like a transfer board: a column per organization, side by side, scrolling sideways; zoomed out to see more of it */}
      <div
        style={{ overflowX: 'auto', paddingBottom: 8 }}
        onScroll={(event) => {
          if (columnNames.current) columnNames.current.scrollLeft = event.currentTarget.scrollLeft
        }}
      >
        <Group align="flex-start" wrap="nowrap" gap={COLUMN_GAP} w="max-content" style={{ zoom: Number(zoom) / 100 }}>
          {shown.map(({ name, groups, columns }) => (
            <Stack key={name} component="section" gap="xs" aria-label={name} w={widthOf(columns)}>
              {name === UNGROUPED && (
                <Text size="sm" c="dimmed">
                  The sheet doesn&apos;t say which organization these are in yet. Someone with the extension can press Sync all callings on LCR&apos;s Organizations page to sort them.
                </Text>
              )}
              {groups.map(group => (
                <Stack key={group.name} gap={6}>
                  {group.name && <Title order={3} size="h5" c="dimmed">{group.name}</Title>}
                  <SimpleGrid cols={columns} spacing="xs" verticalSpacing="xs" style={{ alignItems: 'start' }}>
                    {group.rows.map((row) => {
                      const holder = holderName(row.member)
                      const holderStatus = values[row.key]?.holderStatus
                      return (
                        <Paper key={row.key} withBorder radius="md" p="xs">
                          <Stack gap={6}>
                            <div>
                              <Title order={4} size="h4" lh={1.3}>{row.calling}</Title>
                              {holder
                                ? (
                                    <Text size="lg" fw={500} truncate>
                                      {holderStatus ? <Mark color={HOLDER_STATUS_COLORS[holderStatus]} px={4}>{holder}</Mark> : holder}
                                    </Text>
                                  )
                                : <Badge size="lg" variant="light" color={VACANT_COLOR}>Vacant</Badge>}
                            </div>
                            {holder && (
                              <HolderStatusField
                                row={row}
                                holder={holder}
                                status={holderStatus}
                                onChange={changeHolderStatus}
                                size="md"
                              />
                            )}
                            <CandidatesField
                              row={row}
                              candidates={values[row.key]?.candidates ?? NO_CANDIDATES}
                              options={byCalling.get(callingName(row.calling)) ?? options}
                              names={names}
                              loading={false}
                              held={held}
                              onChange={change}
                              onPick={pick}
                              onUnpick={unpick}
                              onDone={flush}
                              size="md"
                            />
                          </Stack>
                        </Paper>
                      )
                    })}
                  </SimpleGrid>
                </Stack>
              ))}
            </Stack>
          ))}
        </Group>
      </div>
      {callings.length > 0 && !shown.length && (
        <Text c="dimmed" ta="center">
          {organizationNames.every(name => hidden.has(name)) ? 'No organizations picked.' : 'Nothing matches.'}
        </Text>
      )}
    </Stack>
  )
}
