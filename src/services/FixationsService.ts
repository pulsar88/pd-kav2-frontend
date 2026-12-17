import dayjs from 'dayjs'
import ApiService from './ApiService'
import endpointConfig from '@/configs/endpoint.config'
import {
    createEmptyFixationsStatusCounts,
    type FixationsDashboardStats,
    type FixationsStatusCounts,
} from '@/views/fixations/dashboard.constants'
import {
    formatStatsApiDate,
    getDefaultFixationsStatsDateRange,
    mapFixationsStatsStatusesToCounts,
    mapFixationsStatsToFinalStatusTimeline,
    parseStatsApiDate,
    type FixationsStatsStatusApiItem,
} from '@/views/fixations/fixationStatsMapper'
import type {
    CreateFixationClientPayload,
    CreateFixationWizardPayload,
    FixationClient,
    FixationComplex,
    GetFixationClientsParams,
    GetFixationClientsResponse,
    GetFixationHousesParams,
    GetFixationHousesResponse,
    GetFixationManagersParams,
    GetFixationManagersResponse,
} from '@/views/fixations/createWizard.types'
import {
    mapCreateFixationPayloadToApiBody,
    mapFixationCreateClientApiToClient,
    mapFixationCreateManagerApiToManager,
} from '@/views/fixations/fixationCreateMapper'
import type {
    FixationCreateClientApi,
    FixationCreateClientsApiResponse,
    FixationCreateManagersApiResponse,
} from '@/views/fixations/fixationCreateApi.types'
import {
    mapFixationApiItemToFixation,
    unwrapFixationApiResponse,
} from '@/views/fixations/fixationApiMapper'
import {
    buildFixationDetailsParams,
    buildFixationsListParams,
} from '@/views/fixations/fixationApiQuery'
import type {
    FixationApiItem,
    FixationsApiMeta,
    FixationsApiResponse,
    GetFixationsParams,
} from '@/views/fixations/fixationApi.types'
import type { Fixation, GetFixationsResponse } from '@/views/fixations/types'
import { serializeRuPhoneForApi } from '@/views/fixations/utils'
import {
    toAxiosParams,
    type ApiFilterParams,
} from '@/views/objects/realtyPropertyQuery'

const DEFAULT_CLIENTS_PAGE_SIZE = 20
const DEFAULT_MANAGERS_PAGE_SIZE = 20
const DEFAULT_HOUSES_PER_PAGE = 20

const toListMeta = (
    meta:
        | {
              current_page?: number
              last_page?: number
              per_page?: number
              total?: number
          }
        | undefined,
    fallback: {
        page: number
        perPage: number
        total: number
    },
) => ({
    current_page: meta?.current_page ?? fallback.page,
    // Without meta assume a single page to avoid infinite reload loops
    last_page: meta?.last_page ?? 1,
    per_page: meta?.per_page ?? fallback.perPage,
    total: meta?.total ?? fallback.total,
})

const toStatsAgentIdParams = (
    agentId?: number | number[],
): ApiFilterParams => {
    if (agentId == null) {
        return {}
    }

    const ids = (Array.isArray(agentId) ? agentId : [agentId]).filter(
        (id) => Number.isFinite(id),
    )

    if (ids.length === 0) {
        return {}
    }

    // API ожидает agent_id как строку id через запятую: "14,320"
    return { agent_id: ids.join(',') }
}

const toStatsObjectIdParams = (
    objectId?: number | number[],
): ApiFilterParams => {
    if (objectId == null) {
        return {}
    }

    const ids = (Array.isArray(objectId) ? objectId : [objectId]).filter(
        (id) => Number.isFinite(id),
    )

    if (ids.length === 0) {
        return {}
    }

    return { 'object_id[]': ids }
}

export async function apiGetFixationsStats(params: {
    date_from: string
    date_to: string
    agent_id?: number | number[]
    object_id?: number | number[]
}): Promise<FixationGigalogItem[]> {
    // Пустое агентство не должно превращаться в запрос без фильтра agent_id.
    if (Array.isArray(params.agent_id) && params.agent_id.length === 0) {
        return []
    }

    const perPage = 100
    const maxPages = 50
    let page = 1
    let lastPage = 1
    const items: FixationGigalogItem[] = []

    do {
        const response = await ApiService.fetchDataWithAxios<
            FixationGigalogsApiResponse | FixationGigalogItem[]
        >({
            url: endpointConfig.fixationsStats,
            method: 'get',
            params: toAxiosParams({
                date_from: params.date_from,
                date_to: params.date_to,
                page,
                per_page: perPage,
                ...toStatsObjectIdParams(params.object_id),
                ...toStatsAgentIdParams(params.agent_id),
            }),
        })

        if (Array.isArray(response)) {
            items.push(...response)
            break
        }

        const pageItems = Array.isArray(response?.data) ? response.data : []
        items.push(...pageItems)

        lastPage = response?.meta?.last_page ?? 1
        page += 1
    } while (page <= lastPage && page <= maxPages)

    return items
}

export async function apiGetFixationsStatsStatuses(params: {
    date_from: string
    date_to: string
    agent_id?: number | number[]
    object_id?: number | number[]
}): Promise<FixationsStatsStatusApiItem[]> {
    if (Array.isArray(params.agent_id) && params.agent_id.length === 0) {
        return []
    }

    const response = await ApiService.fetchDataWithAxios<
        | {
              data?: FixationsStatsStatusApiItem[]
          }
        | FixationsStatsStatusApiItem[]
    >({
        url: endpointConfig.fixationsStatsStatuses,
        method: 'get',
        params: toAxiosParams({
            date_from: params.date_from,
            date_to: params.date_to,
            ...toStatsObjectIdParams(params.object_id),
            ...toStatsAgentIdParams(params.agent_id),
        }),
    })

    if (Array.isArray(response)) {
        return response
    }

    return Array.isArray(response?.data) ? response.data : []
}

export async function apiGetFixationsStatusCounts(params: {
    date_from: string
    date_to: string
    agent_id?: number | number[]
    object_id?: number | number[]
}): Promise<FixationsStatusCounts> {
    const defaults = getDefaultFixationsStatsDateRange()
    const fromDate = parseStatsApiDate(params.date_from) ?? defaults[0]
    const toDate = parseStatsApiDate(params.date_to) ?? defaults[1]

    try {
        const items = await apiGetFixationsStatsStatuses({
            date_from: formatStatsApiDate(fromDate),
            date_to: formatStatsApiDate(toDate),
            agent_id: params.agent_id,
            object_id: params.object_id,
        })
        return mapFixationsStatsStatusesToCounts(items)
    } catch {
        return createEmptyFixationsStatusCounts()
    }
}

export async function apiGetFixationsTransitionStats(params: {
    date_from: string
    date_to: string
    agent_id?: number | number[]
    object_id?: number | number[]
}): Promise<
    Pick<FixationsDashboardStats, 'dateFrom' | 'dateTo' | 'statusTimeline'>
> {
    const defaults = getDefaultFixationsStatsDateRange()
    const fromDate = parseStatsApiDate(params.date_from) ?? defaults[0]
    const toDate = parseStatsApiDate(params.date_to) ?? defaults[1]
    const dateFrom = formatStatsApiDate(fromDate)
    const dateTo = formatStatsApiDate(toDate)

    try {
        const events = await apiGetFixationsStats({
            date_from: dateFrom,
            date_to: dateTo,
            agent_id: params.agent_id,
            object_id: params.object_id,
        })
        const statusTimeline = mapFixationsStatsToFinalStatusTimeline(
            events,
            fromDate,
            toDate,
        )

        return {
            dateFrom,
            dateTo,
            statusTimeline,
        }
    } catch {
        return {
            dateFrom,
            dateTo,
            statusTimeline: [],
        }
    }
}

export async function apiGetFixationsDashboardStats(params: {
    date_from: string
    date_to: string
    agent_id?: number | number[]
}): Promise<FixationsDashboardStats> {
    const [statusCounts, transitions] = await Promise.all([
        apiGetFixationsStatusCounts(params),
        apiGetFixationsTransitionStats(params),
    ])

    return {
        ...transitions,
        statusCounts,
    }
}

export async function apiGetFixations(
    params: GetFixationsParams = {},
): Promise<GetFixationsResponse> {
    const response = await ApiService.fetchDataWithAxios<FixationsApiResponse>({
        url: endpointConfig.fixations,
        method: 'get',
        params: buildFixationsListParams(params),
    })

    return {
        list: response.data.map(mapFixationApiItemToFixation),
        total: response.meta.total,
        meta: response.meta,
    }
}

export async function apiApproveFixation(id: string | number): Promise<void> {
    await ApiService.fetchDataWithAxios<void>({
        url: endpointConfig.fixationApprove(id),
        method: 'get',
    })
}

export async function apiRejectFixation(id: string | number): Promise<void> {
    await ApiService.fetchDataWithAxios<void>({
        url: endpointConfig.fixationReject(id),
        method: 'get',
    })
}

export async function apiGetFixation(id: string): Promise<Fixation | null> {
    const response = await ApiService.fetchDataWithAxios<
        FixationApiItem | { data?: FixationApiItem | null }
    >({
        url: endpointConfig.fixation(id),
        method: 'get',
        params: buildFixationDetailsParams(),
    })

    const item = unwrapFixationApiResponse(response)
    if (!item) {
        return null
    }

    return mapFixationApiItemToFixation(item)
}

export async function apiGetFixationClients(
    params: GetFixationClientsParams = {},
): Promise<GetFixationClientsResponse> {
    const page = Math.max(1, params.page ?? 1)
    const pageSize = Math.max(1, params.page_size ?? DEFAULT_CLIENTS_PAGE_SIZE)
    const search = params.q?.trim()

    const response =
        await ApiService.fetchDataWithAxios<FixationCreateClientsApiResponse>({
            url: endpointConfig.clients,
            method: 'get',
            params: toAxiosParams({
                page,
                page_size: pageSize,
                with: 'phones',
                ...(search ? { search } : {}),
            }),
        })

    return {
        list: response.data.map(mapFixationCreateClientApiToClient),
        total: response.meta.total,
    }
}

export async function apiGetFixationManagers(
    params: GetFixationManagersParams = {},
): Promise<GetFixationManagersResponse> {
    const page = Math.max(1, params.page ?? 1)
    const pageSize = Math.max(1, params.page_size ?? DEFAULT_MANAGERS_PAGE_SIZE)

    const response =
        await ApiService.fetchDataWithAxios<FixationCreateManagersApiResponse>({
            url: endpointConfig.managers,
            method: 'get',
            params: toAxiosParams({
                page,
                page_size: pageSize,
                ...(params.object_id != null
                    ? { object_id: params.object_id }
                    : {}),
            }),
        })

    const list = response.data.map(mapFixationCreateManagerApiToManager)

    return {
        list,
        meta: toListMeta(response.meta, {
            page,
            perPage: pageSize,
            total: list.length,
        }),
    }
}

export type RealtyObjectListItem = {
    id: number | string
    name: string
    facing?: string | null
    material?: string | null
    building_state?:
        | { value?: string; code?: string; name?: string }
        | string
        | null
    development_start?: string | null
    development_end?: string | null
    address?: string | null
    external_id?: number | null
}

export type RealtyObjectsApiResponse = {
    data: RealtyObjectListItem[]
    meta?: FixationsApiMeta
}

export async function apiGetFixationHouses(
    params: GetFixationHousesParams = {},
): Promise<GetFixationHousesResponse> {
    const page = Math.max(1, params.page ?? 1)
    const perPage = Math.max(1, params.per_page ?? DEFAULT_HOUSES_PER_PAGE)

    const response = await ApiService.fetchDataWithAxios<
        RealtyObjectsApiResponse | RealtyObjectListItem[]
    >({
        url: endpointConfig.realtyObjects,
        method: 'get',
        params: toAxiosParams({
            page,
            per_page: perPage,
            ...(params.search ? { search: params.search } : {}),
            ...(params.region ? { region: params.region } : {}),
        }),
    })

    const rawList = Array.isArray(response)
        ? response
        : Array.isArray(response?.data)
          ? response.data
          : []

    const list: FixationComplex[] = rawList.map((item) => ({
        id: String(item.id),
        name: item.name || '',
        address: item.address?.trim() || '',
        apartments: [],
        managers: [],
    }))

    const meta =
        !Array.isArray(response) && response?.meta ? response.meta : undefined

    return {
        list,
        meta: toListMeta(meta, {
            page,
            perPage,
            total: list.length,
        }),
    }
}

export async function apiCreateFixation(
    data: CreateFixationWizardPayload,
): Promise<{ data: Fixation }> {
    const response = await ApiService.fetchDataWithAxios<{ data: Fixation }>({
        url: endpointConfig.fixations,
        method: 'post',
        data: mapCreateFixationPayloadToApiBody(data),
    })

    return response
}

/**
 * Устанавливает дополнительных клиентов для фиксации
 * @param fixationId - id фиксации
 * @param clients - массив клиентов
 * @param clients.client_id - id клиента
 * @param clients.relation - отношение к клиенту
 * @returns void
 */
export async function apiSetRelatedClientsForFixation({
    fixationId,
    clients,
}: {
    fixationId: string
    clients: { client_id: number; relation: number }[]
}): Promise<void> {
    await ApiService.fetchDataWithAxios({
        url: endpointConfig.fixationRelatedClients(fixationId),
        method: 'post',
        data: { clients: clients },
    })
}

export async function apiCreateFixationClient(
    data: CreateFixationClientPayload,
): Promise<FixationClient> {
    const response = await ApiService.fetchDataWithAxios<
        FixationCreateClientApi | { data: FixationCreateClientApi }
    >({
        url: endpointConfig.clients,
        method: 'post',
        data: {
            name: data.firstName.trim(),
            second_name: data.lastName.trim(),
            last_name: data.middleName?.trim() || undefined,
            phones: [
                {
                    phone: serializeRuPhoneForApi(data.phone),
                    country_code: 'RU',
                },
            ],
        },
    })

    const item =
        'data' in response &&
        response.data &&
        typeof response.data === 'object' &&
        'id' in response.data
            ? response.data
            : (response as unknown as FixationCreateClientApi)

    return mapFixationCreateClientApiToClient(item)
}

export type CreateFixationExtendRequestPayload = {
    fixation_id: number | string
    add_days: number | string
    comment?: string
}

export async function apiCreateFixationExtendRequest(
    payload: CreateFixationExtendRequestPayload,
): Promise<void> {
    const fixationId = parseInt(String(payload.fixation_id), 10)
    const addDays = parseInt(String(payload.add_days), 10)

    const data: Record<string, unknown> = {
        fixation_id: Number.isNaN(fixationId)
            ? Number(payload.fixation_id)
            : fixationId,
        add_days: Number.isNaN(addDays) ? Number(payload.add_days) : addDays,
    }

    if (payload.comment?.trim()) {
        data.comment = payload.comment.trim()
    }

    await ApiService.fetchDataWithAxios({
        url: endpointConfig.fixationExtendRequests,
        method: 'post',
        data,
    })
}

export type FixationExtendRequest = {
    id: number | string
    add_days?: number
    extend_days?: number
    days?: number
    comment?: string | null
    reject_reason?: string | null
    created_at?: string
    updated_at?: string
    status?: string | { value?: string; name?: string; code?: string }
    fixation_id?: number | string
    fixation?: {
        id: number | string
        status?:
            | {
                  value?: string
                  code?: string
                  name?: string
              }
            | string
        max_fix_days?: number
        fixed_till?: string | null
        comment?: string | null
        budget?: number
        meeting_date?: string | null
        preferred_rooms_count?: number | null
        preferred_area?: number | null
        preferred_payment?: string | null
        created_at?: string
        has_extend_request?: boolean
        agent?: {
            id?: number | string
            name?: string
            email?: string | null
            phone?: string | null
            country_code?: string
            roles?: string[]
            agency?: { name?: string } | string
        }
        client?: {
            id?: number | string
            name?: string
            second_name?: string
            last_name?: string
            phone?: string
            phones?: Array<{ phone: string }>
        }
        object?: {
            id?: number | string
            name?: string
            address?: string
            facing?: string
            material?: string
            building_state?: {
                value?: string
                code?: string
                name?: string
            }
            development_start?: string
            development_end?: string
            external_id?: number
        }
        // Additional properties if parsed Fixation
        fullName?: string
        phone?: string
        projectName?: string
        objectName?: string
        address?: string
    } | null
    agent?: {
        id?: number | string
        name?: string
        email?: string | null
        phone?: string | null
        roles?: string[]
        agency?: { name?: string } | string
    }
    reviewer?: {
        id?: number | string
        name?: string
        email?: string | null
        phone?: string | null
        country_code?: string
        roles?: string[]
    }
    client?: {
        id?: number | string
        name?: string
        second_name?: string
        last_name?: string
        phone?: string
        phones?: Array<{ phone: string }>
    }
    object?: {
        id?: number | string
        name?: string
        address?: string
    }
}

export type RestoreFixationPayload = {
    amocrm_status_id?: number
    fixed_till?: string | number | Date
}

export async function apiGetFixationExtendRequests(params?: {
    page?: number
    page_size?: number
    search?: string
    date_from?: string
    date_to?: string
    agency_id?: number
    agent_id?: number
    with?: string
}): Promise<{ list: FixationExtendRequest[]; total: number }> {
    const search = params?.search?.trim()
    const queryParams = toAxiosParams({
        with:
            params?.with ||
            'fixation.object,fixation.client,fixation.client.phones,fixation.agent,reviewer',
        ...(params?.page != null ? { page: params.page } : {}),
        ...(params?.page_size != null ? { page_size: params.page_size } : {}),
        ...(search ? { search } : {}),
        ...(params?.date_from ? { date_from: params.date_from } : {}),
        ...(params?.date_to ? { date_to: params.date_to } : {}),
        ...(params?.agency_id != null ? { agency_id: params.agency_id } : {}),
        ...(params?.agent_id != null ? { agent_id: params.agent_id } : {}),
        sort_by: 'created_at',
        order: 'desc',
    })

    const response = await ApiService.fetchDataWithAxios<
        | FixationExtendRequest[]
        | {
              data: FixationExtendRequest[]
              meta?: FixationsApiMeta
              total?: number
          }
    >({
        url: endpointConfig.fixationExtendRequests,
        method: 'get',
        params: queryParams,
    })

    let rawList: FixationExtendRequest[] = []
    let total = 0

    if (Array.isArray(response)) {
        rawList = response
        total = response.length
    } else if (response && typeof response === 'object') {
        rawList = Array.isArray(response.data) ? response.data : []
        total =
            response.meta?.total ??
            (response as { total?: number }).total ??
            rawList.length
    }

    const sortedList = [...rawList].sort((a, b) => {
        const timeA = Date.parse(a.created_at || '') || 0
        const timeB = Date.parse(b.created_at || '') || 0
        if (timeA !== timeB) return timeB - timeA

        const idA = Number(a.id)
        const idB = Number(b.id)
        if (Number.isFinite(idA) && Number.isFinite(idB) && idA !== idB) {
            return idB - idA
        }
        return String(b.id).localeCompare(String(a.id))
    })

    return {
        list: sortedList,
        total,
    }
}

export async function apiApproveFixationExtendRequest(
    id: string | number,
): Promise<void> {
    await ApiService.fetchDataWithAxios({
        url: endpointConfig.fixationExtendRequestApprove(id),
        method: 'post',
    })
}

export async function apiRejectFixationExtendRequest(
    id: string | number,
    rejectReason?: string,
): Promise<void> {
    const trimmed = rejectReason?.trim()
    await ApiService.fetchDataWithAxios({
        url: endpointConfig.fixationExtendRequestReject(id),
        method: 'post',
        ...(trimmed ? { data: { reject_reason: trimmed } } : {}),
    })
}

export type AmoStatus = {
    id: number
    name: string
    external_id?: number
    sort?: number
    color?: string
    ignore?: number
    add_fix_days?: number
    fix_status?: string | null
}

export async function apiGetAmoStatuses(): Promise<AmoStatus[]> {
    const response = await ApiService.fetchDataWithAxios<
        AmoStatus[] | { data: AmoStatus[] }
    >({
        url: endpointConfig.amoStatuses,
        method: 'get',
    })

    if (Array.isArray(response)) {
        return response
    }

    if (response && Array.isArray((response as { data?: AmoStatus[] }).data)) {
        return (response as { data: AmoStatus[] }).data
    }

    return []
}

export function formatFixedTillToDateString(
    value?: string | number | Date,
): string {
    if (!value) {
        return dayjs().add(1, 'day').format('DD.MM.YYYY')
    }
    if (value instanceof Date) {
        return dayjs(value).format('DD.MM.YYYY')
    }
    if (typeof value === 'number') {
        const days = Math.max(1, Math.round(value))
        return dayjs().add(days, 'day').format('DD.MM.YYYY')
    }
    const trimmed = String(value).trim()
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) {
        return trimmed
    }
    const num = parseInt(trimmed, 10)
    if (!isNaN(num) && String(num) === trimmed) {
        const days = Math.max(1, num)
        return dayjs().add(days, 'day').format('DD.MM.YYYY')
    }
    const parsed = dayjs(trimmed)
    if (parsed.isValid()) {
        return parsed.format('DD.MM.YYYY')
    }
    return dayjs().add(1, 'day').format('DD.MM.YYYY')
}

export type FixationGigalogMetaStatus = {
    value?: string
    code?: string
    name?: string
}

export type FixationGigalogMetaChange = {
    status?: FixationGigalogMetaStatus | string
    fixed_till?: string
    [key: string]: unknown
}

export type FixationGigalogMeta =
    | {
          old?: FixationGigalogMetaChange
          attributes?: FixationGigalogMetaChange
          loaded?: unknown[]
      }
    | unknown[]
    | null

export type FixationGigalogItem = {
    id: number
    code?: string
    subject_id?: number
    subject_code?: string
    causer_id?: number | null
    causer_code?: string | null
    group?: {
        name: string
        code: string
    }
    meta?: FixationGigalogMeta
    message: string
    created_at: string
}

export type FixationGigalogsApiResponse = {
    data: FixationGigalogItem[]
    links?: {
        first?: string | null
        last?: string | null
        prev?: string | null
        next?: string | null
    }
    meta?: {
        current_page: number
        from?: number
        last_page: number
        per_page: number
        to?: number
        total: number
    }
}

export async function apiGetFixationGigalogs(
    fixationId: string | number,
    params: { page?: number; per_page?: number } = {},
): Promise<FixationGigalogsApiResponse> {
    const page = params.page ?? 1
    const perPage = params.per_page ?? 20

    const response =
        await ApiService.fetchDataWithAxios<FixationGigalogsApiResponse>({
            url: endpointConfig.fixationGigalogs(fixationId),
            method: 'get',
            params: {
                page,
                per_page: perPage,
            },
        })

    return response
}

export async function apiRestoreFixation(
    fixationId: string | number,
    payload: RestoreFixationPayload = {},
): Promise<void> {
    const fixedTillString = formatFixedTillToDateString(payload.fixed_till)

    await ApiService.fetchDataWithAxios({
        url: endpointConfig.fixationRestore(fixationId),
        method: 'post',
        data: {
            amocrm_status_id: Number(payload.amocrm_status_id) || 0,
            fixed_till: fixedTillString,
        },
    })
}

export type FixationExportStatus = {
    value: string
    code: string
    name: string
}

export type FixationExportFile = {
    id: number
    uuid?: string
    name?: string
    file_name?: string
    mime_type?: string
    size?: number
    src?: string
    upload_date?: string
    base_url?: string
    url_path?: string
}

export type FixationExportItem = {
    id: number
    status?: FixationExportStatus
    params?: string
    failed_at?: string | null
    generated_at?: string | null
    file?: FixationExportFile | null
}

export type GetFixationExportsParams = {
    page?: number
    per_page?: number
    status?: string
    sort_by?: string
    order?: 'asc' | 'desc'
}

export type GetFixationExportsResponse = {
    data: FixationExportItem[]
    meta?: FixationsApiMeta
}

export type CreateFixationExportPayload = {
    agency_id?: number[]
    realty_object_id?: number[]
    status?: string[]
    date_from?: string
    date_to?: string
}

export async function apiGetFixationExports(
    params: GetFixationExportsParams = {},
): Promise<GetFixationExportsResponse> {
    const page = Math.max(1, params.page ?? 1)
    const perPage = Math.max(1, params.per_page ?? 20)

    const response = await ApiService.fetchDataWithAxios<
        GetFixationExportsResponse | FixationExportItem[]
    >({
        url: endpointConfig.fixationExportList,
        method: 'get',
        params: toAxiosParams({
            page,
            per_page: perPage,
            ...(params.status ? { status: params.status } : {}),
            ...(params.sort_by ? { sort_by: params.sort_by } : {}),
            ...(params.order ? { order: params.order } : {}),
        }),
    })

    if (Array.isArray(response)) {
        return { data: response }
    }
    return {
        data: response.data ?? [],
        meta: response.meta,
    }
}

export async function apiCreateFixationExport(
    payload: CreateFixationExportPayload,
): Promise<FixationExportItem> {
    const response = await ApiService.fetchDataWithAxios<{
        data: FixationExportItem
    }>({
        url: endpointConfig.fixationExportCreate,
        method: 'post',
        data: payload,
    })
    return response.data
}

export async function apiGetFixationExport(
    exportId: number | string,
): Promise<FixationExportItem> {
    const response = await ApiService.fetchDataWithAxios<{
        data: FixationExportItem
    }>({
        url: endpointConfig.fixationExportItem(exportId),
        method: 'get',
    })
    return response.data
}

export async function apiDeleteFixationExport(
    exportId: number | string,
): Promise<void> {
    await ApiService.fetchDataWithAxios<void>({
        url: endpointConfig.fixationExportItem(exportId),
        method: 'delete',
    })
}

export function getFixationExportDownloadUrl(exportId: number | string): string {
    return endpointConfig.fixationExportDownload(exportId)
}

export async function apiDownloadFixationExport(
    exportId: number | string,
    fileName = 'fixations_export.xlsx',
): Promise<void> {
    const data = await ApiService.fetchDataWithAxios<Blob>({
        url: endpointConfig.fixationExportDownload(exportId),
        method: 'get',
        responseType: 'blob',
    })
    const blob = new Blob([data])
    const url = window.URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', fileName)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
}
