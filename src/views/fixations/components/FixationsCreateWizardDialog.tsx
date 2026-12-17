import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import classNames from '@/utils/classNames'
import useResponsive from '@/utils/hooks/useResponsive'
import Alert from '@/components/ui/Alert'
import Button from '@/components/ui/Button'
import Dialog from '@/components/ui/Dialog'
import Steps from '@/components/ui/Steps'
import Table from '@/components/ui/Table'
import Input from '@/components/ui/Input'
import Select, { Option as SelectMenuOption } from '@/components/ui/Select'
import Dropdown from '@/components/ui/Dropdown'
import Spinner from '@/components/ui/Spinner'
import Pagination from '@/components/ui/Pagination'
import CloseButton from '@/components/ui/CloseButton'
import AsyncSelect from 'react-select/async'
import { components } from 'react-select'
import type { GroupBase, MenuListProps } from 'react-select'
import DatePicker from '@/components/ui/DatePicker'
import { Form, FormItem } from '@/components/ui/Form'
import Checkbox from '@/components/ui/Checkbox'
import PhoneInput from '@/components/shared/PhoneInput'
import Notification from '@/components/ui/Notification'
import toast from '@/components/ui/toast'
import ConfirmDialog from '@/components/shared/ConfirmDialog'
import {
    apiCreateFixation,
    apiCreateFixationClient,
    apiGetFixationClients,
    apiGetFixationHouses,
    apiGetFixationManagers,
    apiSetRelatedClientsForFixation,
} from '@/services/FixationsService'
import { getApiErrorMessage } from '@/services/auth/authUtils'
import {
    apiGetCheckboard,
    apiGetRealtyObject,
    apiGetRealtyProjectRegions,
    type RealtyProjectRegion,
} from '@/services/ObjectsService'
import { zodResolver } from '@hookform/resolvers/zod'
import { Controller, useForm } from 'react-hook-form'
import { z } from 'zod'
import { lastNameFieldValidation, firstNameFieldValidation, middleNameFieldValidation, normalizeHumanName, splitPastedFullName } from '../nameValidation'
import 'dayjs/locale/ru'
import debounce from 'lodash/debounce'
import { HiChevronDown } from 'react-icons/hi'
import {
    TbArrowLeft,
    TbArrowsMaximize,
    TbBuilding,
    TbCheck,
    TbMessage,
    TbNote,
    TbPlus,
    TbTrash,
    TbUser,
    TbUsers,
} from 'react-icons/tb'
import CheckboardClassic from '@/views/objects/components/checkboard/CheckboardClassic'
import CheckboardLegend from '@/views/objects/components/checkboard/CheckboardLegend'
import {
    collectStatuses,
    findBuildingPropertyById,
} from '@/views/objects/checkboardUtils'
import type {
    CheckboardBuilding,
    CheckboardCellLabel,
    CheckboardProperty,
} from '@/views/objects/checkboard.types'
import type {
    FixationApartment,
    FixationClient,
    FixationComplex,
    FixationCreateInitialSelection,
    FixationManager,
} from '../createWizard.types'
import {
    formatFixationKinship,
    fixationKinshipOptions,
    formatRuPhone,
    normalizeRuPhoneDigits,
    phonesMatch,
    RU_PHONE_REGEX,
} from '../utils'
import { useSessionUser } from '@/store/authStore'

const { THead, TBody, Tr, Th, Td } = Table

type WizardStep =
    | 'client'
    | 'client-create'
    | 'complex'
    | 'note'
    | 'relatives'
    | 'confirm'

type SelectedRelative = {
    client: FixationClient
    relation: string
}

type ManagerSelection = FixationManager | 'any'

type ExistingClientConflict = {
    client: FixationClient
    mode: 'client' | 'relative'
    relation?: string
}

type FixationsCreateWizardDialogProps = {
    isOpen: boolean
    initialSelection?: FixationCreateInitialSelection | null
    onClose: () => void
    onSuccess?: () => void
}

type SelectOption = {
    value: string
    label: string
}

type ClientSelectOption = SelectOption & {
    client: FixationClient
}

const CLIENTS_PAGE_SIZE = 20

/**
 * Расширенные шаги wizard (помещение, предпочтения, родственники, комментарий).
 */
const WIZARD_EXTENDED_FIELDS_ENABLED = true

const STEP_INDEX: Record<
    Exclude<WizardStep, 'client-create'>,
    number
> = {
    client: 0,
    complex: 1,
    note: 2,
    relatives: 3,
    confirm: 4,
}

const STEP_BY_INDEX: Record<
    number,
    Exclude<WizardStep, 'client-create'>
> = {
    0: 'client',
    1: 'complex',
    2: 'note',
    3: 'relatives',
    4: 'confirm',
}

const STEP_META: Record<
    Exclude<WizardStep, 'client-create'>,
    { title: string; description: string }
> = {
    client: {
        title: 'Клиент',
        description: 'Выберите клиента из списка или создайте нового',
    },
    complex: {
        title: 'Дом и менеджер',
        description: 'Выберите дом и при необходимости менеджера',
    },
    note: {
        title: 'Предпочтения',
        description: 'Укажите комментарий и пожелания к объекту',
    },
    relatives: {
        title: 'Родственники',
        description: 'Добавьте родственников клиента при необходимости',
    },
    confirm: {
        title: 'Подтверждение',
        description: 'Проверьте данные перед созданием фиксации',
    },
}

const SELECTED_ROW_CLASS =
    'border-l-2 border-l-primary bg-primary/10 dark:bg-primary/15'

const formatYMD = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
        2,
        '0',
    )}-${String(date.getDate()).padStart(2, '0')}`

const formatYMDToDMY = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
    if (!match) return value
    const [, y, m, d] = match
    return `${d}.${m}.${y}`
}

const formatBudgetValue = (value: string) => {
    const digits = value.replace(/\D/g, '')
    if (!digits) return ''

    return new Intl.NumberFormat('ru-RU').format(Number(digits))
}

const formatSelectedPremiseLabel = (premise: FixationApartment) => {
    const parts = [`№ ${premise.number}`]

    if (premise.rooms && premise.rooms > 0) {
        parts.push(`${premise.rooms}-комн.`)
    }

    return parts.join(' · ')
}

const formatPremiseInterestComment = (premise: FixationApartment) => {
    const details = [`№${premise.number}`]

    if (premise.rooms && premise.rooms > 0) {
        details.push(`${premise.rooms}-комн.`)
    }

    return `Интересует помещение ${details.join(', ')}`
}

const buildFixationComment = (
    premise: FixationApartment | null,
    note: string,
    aggregatorAgent?: { name: string; phone: string } | null,
) => {
    const parts: string[] = []

    if (premise) {
        parts.push(formatPremiseInterestComment(premise))
    }

    if (aggregatorAgent?.name || aggregatorAgent?.phone) {
        const agentParts = [
            aggregatorAgent.name.trim(),
            aggregatorAgent.phone.trim(),
        ].filter(Boolean)
        if (agentParts.length > 0) {
            parts.push(`Агент: ${agentParts.join(', ')}`)
        }
    }

    const trimmedNote = note.trim()
    if (trimmedNote) {
        parts.push(trimmedNote)
    }

    return parts.length > 0 ? parts.join('\n') : undefined
}

type PremiseSelectionControlsProps = {
    selectedApartment: FixationApartment | null
    onClearSelection: () => void
}

const PremiseSelectionControls = ({
    selectedApartment,
    onClearSelection,
}: PremiseSelectionControlsProps) => {
    if (selectedApartment) {
        return (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                    Выбрано:{' '}
                    {formatSelectedPremiseLabel(selectedApartment)}
                </span>
                <Button
                    type="button"
                    size="sm"
                    variant="plain"
                    onClick={onClearSelection}
                >
                    Сбросить
                </Button>
            </div>
        )
    }

    return (
        <p className="text-xs text-gray-500 dark:text-gray-400">
            Фиксация будет создана без помещения. Выберите
            помещение на шахматке ниже, если нужно указать конкретное.
        </p>
    )
}

const SELECT_MENU_CLOSE_SCROLL_PX = 56
const HOUSES_PER_PAGE = 20
const MANAGERS_PER_PAGE = 20

const selectMenuProps = {
    menuPortalTarget:
        typeof document !== 'undefined' ? document.body : undefined,
    menuPosition: 'fixed' as const,
    closeMenuOnScroll: false,
    styles: {
        menuPortal: (base: Record<string, unknown>) => ({
            ...base,
            zIndex: 60,
        }),
    },
}

type InfiniteSelectProps = {
    isLoadingMore?: boolean
}

const mergeById = <T extends { id: string }>(prev: T[], next: T[]): T[] => {
    if (next.length === 0) return prev

    const seen = new Set(prev.map((item) => item.id))
    const uniqueNext = next.filter((item) => !seen.has(item.id))

    return uniqueNext.length > 0 ? [...prev, ...uniqueNext] : prev
}

const InfiniteSelectMenuList = (
    props: MenuListProps<SelectOption, false, GroupBase<SelectOption>>,
) => {
    const isLoadingMore = Boolean(
        (props.selectProps as InfiniteSelectProps).isLoadingMore,
    )
    const onMenuScrollToBottom = props.selectProps?.onMenuScrollToBottom
    const prevScrollTopRef = useRef(0)

    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const { scrollTop, scrollHeight, clientHeight } = e.currentTarget
        if (
            scrollTop > prevScrollTopRef.current &&
            scrollHeight - scrollTop - clientHeight <= 50
        ) {
            onMenuScrollToBottom?.(e as unknown as WheelEvent)
        }
        prevScrollTopRef.current = scrollTop
    }

    // Скролл у MenuList, а не у обёртки — scroll-события не всплывают
    return (
        <div>
            <components.MenuList
                {...props}
                innerProps={{
                    ...props.innerProps,
                    onScroll: (e) => {
                        props.innerProps?.onScroll?.(e)
                        handleScroll(e)
                    },
                }}
            />
            {isLoadingMore ? (
                <div className="flex items-center justify-center gap-2 py-2 text-xs text-gray-400">
                    <Spinner size={14} />
                    Загрузка...
                </div>
            ) : null}
        </div>
    )
}

const isSelectControlFocused = () => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return false

    return (
        active.getAttribute('role') === 'combobox' ||
        active.closest('.select__control') != null ||
        active.closest('.select-control') != null
    )
}

const closeOpenSelectMenus = () => {
    const active = document.activeElement
    if (!(active instanceof HTMLElement)) return

    if (isSelectControlFocused()) {
        active.blur()
    }
}

const desiredAreaOptions: SelectOption[] = [
    { value: '10', label: '0-30' },
    { value: '20', label: '30-50' },
    { value: '30', label: '50-70' },
    { value: '40', label: '70-90' },
    { value: '50', label: '90+' },
]

const desiredRoomsOptions: SelectOption[] = [
    { value: '10', label: 'Студия' },
    { value: '20', label: '1 / 1+' },
    { value: '30', label: '2 / 2+' },
    { value: '40', label: '3 / 3+' },
    { value: '50', label: '4 / 4+' },
    { value: '1000', label: 'Другое' },
]

const paymentFormatOptions: SelectOption[] = [
    { value: '10', label: 'Наличные' },
    { value: '20', label: 'Ипотека' },
    { value: '30', label: 'Рассрочка' },
    { value: '40', label: 'Материнский капитал' },
    { value: '50', label: 'Сертификаты' },
    { value: '60', label: 'Трейд-ин' },
    { value: '1000', label: 'Неизвестно' },
]

const CLIENT_PERSONAL_DATA_CONSENT_TEXT =
    'Подтверждаю, что Персональные данные Клиента получены мной законным способом, я располагаю необходимым законным основанием для их передачи Оператору, предоставленные сведения являются достоверными и актуальными, а в случае обработки на основании согласия Клиента согласие получено до передачи персональных данных Оператору'



const clientCreateSchema = z.object({
    lastName: lastNameFieldValidation,
    firstName: firstNameFieldValidation,
    middleName: middleNameFieldValidation,
    phone: z
        .string()
        .min(1, { message: 'Введите номер телефона' })
        .regex(RU_PHONE_REGEX, {
            message: 'Введите номер телефона',
        }),
    personalDataConsent: z.boolean().refine((value) => value, {
        message: 'Необходимо подтверждение',
    }),
})

type ClientCreateSchema = z.infer<typeof clientCreateSchema>

const relativeCreateSchema = z.object({
    lastName: lastNameFieldValidation,
    firstName: firstNameFieldValidation,
    middleName: middleNameFieldValidation,
    phone: z
        .string()
        .min(1, { message: 'Введите номер телефона' })
        .regex(RU_PHONE_REGEX, {
            message: 'Введите номер телефона',
        }),
    relation: z.string().min(1, { message: 'Выберите степень родства' }),
})

type RelativeCreateSchema = z.infer<typeof relativeCreateSchema>

const emptyClientForm: ClientCreateSchema = {
    lastName: '',
    firstName: '',
    middleName: '',
    phone: '',
    personalDataConsent: false,
}

const emptyRelativeForm: RelativeCreateSchema = {
    lastName: '',
    firstName: '',
    middleName: '',
    phone: '',
    relation: '',
}

const SummaryCard = ({
    icon,
    label,
    title,
    subtitle,
    isFilled = true,
    scrollableContent = false,
    onEdit,
}: {
    icon: ReactNode
    label: string
    title: string
    subtitle?: string
    isFilled?: boolean
    scrollableContent?: boolean
    onEdit: () => void
}) => (
    <div className="rounded-2xl border border-gray-200 p-4 dark:border-gray-700">
        <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-gray-600 dark:text-gray-300">
                <span className="text-xl">{icon}</span>
                <p className="text-xs font-semibold uppercase tracking-wider">
                    {label}
                </p>
            </div>
            <span
                className={classNames(
                    'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold',
                    isFilled
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                        : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
                )}
            >
                {isFilled ? <TbCheck className="text-sm" /> : null}
                {isFilled ? 'Указано' : 'Не указано'}
            </span>
        </div>
        <p
            className={classNames(
                'mt-3 text-base font-semibold text-gray-900 dark:text-gray-100',
                scrollableContent &&
                    'max-h-28 overflow-y-auto whitespace-pre-wrap break-words pr-1 text-sm font-medium leading-relaxed',
            )}
        >
            {title}
        </p>
        {subtitle ? (
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                {subtitle}
            </p>
        ) : null}
        <Button
            type="button"
            size="sm"
            className="mt-3"
            onClick={onEdit}
        >
            Изменить
        </Button>
    </div>
)

const pastedNameFieldOptions = {
    shouldDirty: true,
    shouldTouch: true,
    shouldValidate: true,
} as const

const FixationsCreateWizardDialog = ({
    isOpen,
    initialSelection = null,
    onClose,
    onSuccess,
}: FixationsCreateWizardDialogProps) => {
    const { smaller } = useResponsive()
    const isMobile = Boolean(smaller?.sm)

    const [step, setStep] = useState<WizardStep>('client')
    const [isSubmitting, setIsSubmitting] = useState(false)
    const [isCreatingClient, setIsCreatingClient] = useState(false)
    const [isCreatingRelative, setIsCreatingRelative] = useState(false)
    const [isSubmittingRelative, setIsSubmittingRelative] = useState(false)
    const [existingClientConflict, setExistingClientConflict] =
        useState<ExistingClientConflict | null>(null)
    const contentScrollRef = useRef<HTMLDivElement | null>(null)
    const clientsTableScrollRef = useRef<HTMLDivElement | null>(null)
    const initialSelectionAppliedRef = useRef(false)
    const selectMenuScrollAnchorRef = useRef<number | null>(null)
    const complexesPageRef = useRef(1)
    const complexesHasMoreRef = useRef(false)
    const complexesLoadingMoreRef = useRef(false)
    const managersPageRef = useRef(1)
    const managersHasMoreRef = useRef(false)
    const managersLoadingMoreRef = useRef(false)

    const [clients, setClients] = useState<FixationClient[]>([])
    const [clientsTotal, setClientsTotal] = useState(0)
    const [clientsPageIndex, setClientsPageIndex] = useState(1)
    const clientsPageSize = CLIENTS_PAGE_SIZE
    const [hasClientsLoaded, setHasClientsLoaded] = useState(false)
    const [regions, setRegions] = useState<RealtyProjectRegion[]>([])
    const [selectedRegion, setSelectedRegion] = useState('')
    const [isRegionsLoading, setIsRegionsLoading] = useState(false)
    const [complexes, setComplexes] = useState<FixationComplex[]>([])
    const [managers, setManagers] = useState<FixationManager[]>([])
    const [isClientsLoading, setIsClientsLoading] = useState(false)
    const [isComplexesLoading, setIsComplexesLoading] = useState(false)
    const [isComplexesLoadingMore, setIsComplexesLoadingMore] = useState(false)
    const [isManagersLoading, setIsManagersLoading] = useState(false)
    const [isManagersLoadingMore, setIsManagersLoadingMore] = useState(false)

    const [clientPhoneQuery, setClientPhoneQuery] = useState('')
    const [clientSearchQuery, setClientSearchQuery] = useState('')

    const [selectedClient, setSelectedClient] = useState<FixationClient | null>(
        null,
    )
    const [selectedComplex, setSelectedComplex] =
        useState<FixationComplex | null>(null)
    const [selectedApartment, setSelectedApartment] =
        useState<FixationApartment | null>(null)
    const [selectedPropertyId, setSelectedPropertyId] = useState<number | null>(
        null,
    )
    const [isApartmentCheckboardCollapsed, setIsApartmentCheckboardCollapsed] =
        useState(true)
    const [isCheckboardFullscreen, setIsCheckboardFullscreen] = useState(false)
    const [selectedManager, setSelectedManager] =
        useState<ManagerSelection | null>(null)
    const [selectedRelatives, setSelectedRelatives] = useState<
        SelectedRelative[]
    >([])
    const [note, setNote] = useState('')
    const [desiredArea, setDesiredArea] = useState('')
    const [desiredRooms, setDesiredRooms] = useState('')
    const [paymentFormat, setPaymentFormat] = useState('')
    const [budget, setBudget] = useState('')
    const [meetingDate, setMeetingDate] = useState('')
    const [aggregatorAgentName, setAggregatorAgentName] = useState('')
    const [aggregatorAgentPhone, setAggregatorAgentPhone] = useState('')
    const [showAggregatorErrors, setShowAggregatorErrors] = useState(false)

    const user = useSessionUser((state) => state.user)
    const isAggregatorAgency = user.agency?.is_aggregator === 1
    const canProceedFromAggregatorFields =
        !isAggregatorAgency ||
        (Boolean(aggregatorAgentName.trim()) &&
            RU_PHONE_REGEX.test(aggregatorAgentPhone))

    const {
        control: clientControl,
        handleSubmit: handleClientSubmit,
        reset: resetClientForm,
        setValue: setClientValue,
        formState: { errors: clientErrors, isValid: isClientFormValid },
    } = useForm<ClientCreateSchema>({
        defaultValues: emptyClientForm,
        resolver: zodResolver(clientCreateSchema),
        mode: 'onChange',
    })

    const {
        control: relativeControl,
        handleSubmit: handleRelativeSubmit,
        reset: resetRelativeForm,
        setValue: setRelativeValue,
        formState: { errors: relativeErrors, isValid: isRelativeFormValid },
    } = useForm<RelativeCreateSchema>({
        defaultValues: emptyRelativeForm,
        resolver: zodResolver(relativeCreateSchema),
        mode: 'onChange',
    })

    const handleClientNamePaste = (event: ClipboardEvent<HTMLInputElement>) => {
        const parsed = splitPastedFullName(event.clipboardData.getData('text'))
        if (!parsed) return
        event.preventDefault()
        setClientValue('lastName', parsed.lastName, pastedNameFieldOptions)
        setClientValue('firstName', parsed.firstName, pastedNameFieldOptions)
        setClientValue('middleName', parsed.middleName, pastedNameFieldOptions)
    }

    const handleRelativeNamePaste = (event: ClipboardEvent<HTMLInputElement>) => {
        const parsed = splitPastedFullName(event.clipboardData.getData('text'))
        if (!parsed) return
        event.preventDefault()
        setRelativeValue('lastName', parsed.lastName, pastedNameFieldOptions)
        setRelativeValue('firstName', parsed.firstName, pastedNameFieldOptions)
        setRelativeValue('middleName', parsed.middleName, pastedNameFieldOptions)
    }

    const resetWizard = () => {
        setStep('client')
        setSelectedClient(null)
        setSelectedRegion('')
        setSelectedComplex(null)
        setSelectedApartment(null)
        setSelectedPropertyId(null)
        setIsApartmentCheckboardCollapsed(true)
        setIsCheckboardFullscreen(false)
        setSelectedManager(null)
        setSelectedRelatives([])
        setIsCreatingRelative(false)
        setIsSubmittingRelative(false)
        setExistingClientConflict(null)
        setNote('')
        setClientPhoneQuery('')
        setClientSearchQuery('')
        setClientsTotal(0)
        setClientsPageIndex(1)
        setHasClientsLoaded(false)
        setComplexes([])
        setManagers([])
        setIsRegionsLoading(false)
        setIsComplexesLoading(false)
        setIsComplexesLoadingMore(false)
        setIsManagersLoading(false)
        setIsManagersLoadingMore(false)
        complexesPageRef.current = 1
        complexesHasMoreRef.current = false
        complexesLoadingMoreRef.current = false
        managersPageRef.current = 1
        managersHasMoreRef.current = false
        managersLoadingMoreRef.current = false
        setDesiredArea('')
        setDesiredRooms('')
        setPaymentFormat('')
        setBudget('')
        setMeetingDate('')
        resetClientForm(emptyClientForm)
        resetRelativeForm(emptyRelativeForm)
        initialSelectionAppliedRef.current = false
    }

    useEffect(() => {
        if (!isOpen) {
            resetWizard()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen])

    useEffect(() => {
        if (contentScrollRef.current) {
            contentScrollRef.current.scrollTop = 0
        }
        if (clientsTableScrollRef.current) {
            clientsTableScrollRef.current.scrollTop = 0
        }
    }, [step])

    useEffect(() => {
        if (!isOpen || step !== 'client') {
            return
        }

        const timer = window.setTimeout(() => {
            setClientSearchQuery(clientPhoneQuery.trim())
        }, 300)

        return () => {
            window.clearTimeout(timer)
        }
    }, [isOpen, step, clientPhoneQuery])

    useEffect(() => {
        if (!isOpen || step !== 'client') {
            return
        }

        let cancelled = false

        const loadClients = async () => {
            setIsClientsLoading(true)
            try {
                const response = await apiGetFixationClients({
                    q: clientSearchQuery || undefined,
                    page: clientsPageIndex,
                    page_size: clientsPageSize,
                })
                if (!cancelled) {
                    setClients(response.list || [])
                    setClientsTotal(response.total || 0)
                    setHasClientsLoaded(true)
                }
            } catch {
                if (!cancelled) {
                    setClients([])
                    setClientsTotal(0)
                    setHasClientsLoaded(true)
                }
            } finally {
                if (!cancelled) {
                    setIsClientsLoading(false)
                }
            }
        }

        void loadClients()

        return () => {
            cancelled = true
        }
    }, [
        isOpen,
        step,
        clientSearchQuery,
        clientsPageIndex,
    ])

    const orderedClients = useMemo(() => {
        if (!selectedClient) return clients

        const withoutSelected = clients.filter(
            (client) => client.id !== selectedClient.id,
        )

        return [selectedClient, ...withoutSelected]
    }, [clients, selectedClient])

    const relativeOptionComponents = useMemo(
        () => ({
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            Option: (props: any) => (
                <SelectMenuOption
                    {...props}
                    customLabel={(data: ClientSelectOption) => (
                        <div className="ml-2 min-w-0 py-0.5">
                            <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2">
                                <span className="truncate text-sm font-medium">
                                    {data.client.fullName}
                                </span>
                                <span className="truncate text-xs text-gray-500 dark:text-gray-400 sm:text-sm sm:text-inherit sm:opacity-80">
                                    {data.client.phone}
                                </span>
                            </div>
                        </div>
                    )}
                />
            ),
        }),
        [],
    )

    useEffect(() => {
        if (!isOpen) {
            return
        }

        let cancelled = false

        const loadRegions = async () => {
            setIsRegionsLoading(true)
            try {
                const result = await apiGetRealtyProjectRegions()
                if (!cancelled) {
                    setRegions(result)
                }
            } catch {
                if (!cancelled) {
                    setRegions([])
                }
            } finally {
                if (!cancelled) {
                    setIsRegionsLoading(false)
                }
            }
        }

        void loadRegions()

        return () => {
            cancelled = true
        }
    }, [isOpen])

    useEffect(() => {
        if (
            !isOpen ||
            selectedRegion ||
            !initialSelection?.complexId
        ) {
            return
        }

        let cancelled = false

        const resolveRegionFromComplex = async () => {
            try {
                const selectedObject = await apiGetRealtyObject(
                    initialSelection.complexId!,
                )
                const region = selectedObject?.region
                if (!cancelled && region) {
                    setSelectedRegion(region)
                }
            } catch {
                // region stays empty — user picks it manually
            }
        }

        void resolveRegionFromComplex()

        return () => {
            cancelled = true
        }
    }, [isOpen, selectedRegion, initialSelection?.complexId])

    useEffect(() => {
        if (!isOpen || step !== 'complex' || !selectedRegion) {
            return
        }

        let cancelled = false

        const loadComplexes = async () => {
            setIsComplexesLoading(true)
            complexesPageRef.current = 1
            complexesHasMoreRef.current = false
            complexesLoadingMoreRef.current = false

            try {
                const response = await apiGetFixationHouses({
                    page: 1,
                    per_page: HOUSES_PER_PAGE,
                    region: selectedRegion,
                })
                if (cancelled) return

                let list = response.list || []
                const currentPage = response.meta.current_page
                const lastPage = response.meta.last_page
                const more = currentPage < lastPage

                if (
                    !initialSelectionAppliedRef.current &&
                    initialSelection?.complexId &&
                    !list.some((item) => item.id === initialSelection.complexId)
                ) {
                    try {
                        const selectedObject = await apiGetRealtyObject(
                            initialSelection.complexId,
                        )
                        if (
                            selectedObject &&
                            !cancelled &&
                            (!selectedObject.region ||
                                selectedObject.region === selectedRegion)
                        ) {
                            list = [
                                {
                                    id: selectedObject.id,
                                    name: selectedObject.name,
                                    address:
                                        selectedObject.address?.trim() || '',
                                    apartments: [],
                                    managers: [],
                                },
                                ...list,
                            ]
                        }
                    } catch {
                        // keep first page as-is if preselected object fetch fails
                    }
                }

                if (cancelled) return

                setComplexes(list)
                complexesPageRef.current = currentPage
                complexesHasMoreRef.current = more
            } catch {
                if (!cancelled) {
                    setComplexes([])
                    complexesPageRef.current = 1
                    complexesHasMoreRef.current = false
                }
            } finally {
                if (!cancelled) {
                    setIsComplexesLoading(false)
                }
            }
        }

        void loadComplexes()

        return () => {
            cancelled = true
        }
    }, [isOpen, step, selectedRegion, initialSelection?.complexId])

    const handleComplexesMenuScrollToBottom = useCallback(async () => {
        if (
            !selectedRegion ||
            complexesLoadingMoreRef.current ||
            !complexesHasMoreRef.current ||
            isComplexesLoading
        ) {
            return
        }

        complexesLoadingMoreRef.current = true
        setIsComplexesLoadingMore(true)

        const nextPage = complexesPageRef.current + 1

        try {
            const response = await apiGetFixationHouses({
                page: nextPage,
                per_page: HOUSES_PER_PAGE,
                region: selectedRegion,
            })
            const currentPage = response.meta.current_page
            const lastPage = response.meta.last_page
            const more = currentPage < lastPage

            setComplexes((prev) => mergeById(prev, response.list || []))
            complexesPageRef.current = currentPage
            complexesHasMoreRef.current = more
        } catch (err: unknown) {
            toast.push(
                <Notification type="danger">
                    {getApiErrorMessage(
                        err,
                        'Не удалось загрузить список домов',
                    )}
                </Notification>,
                { placement: 'top-center' },
            )
        } finally {
            complexesLoadingMoreRef.current = false
            setIsComplexesLoadingMore(false)
        }
    }, [isComplexesLoading, selectedRegion])

    useEffect(() => {
        if (!isOpen || step !== 'complex' || !selectedComplex?.id) {
            if (!selectedComplex?.id) {
                setManagers([])
                managersPageRef.current = 1
                managersHasMoreRef.current = false
            }
            return
        }

        let cancelled = false
        const objectId = selectedComplex.id

        const loadManagers = async () => {
            setIsManagersLoading(true)
            setManagers([])
            managersPageRef.current = 1
            managersHasMoreRef.current = false
            managersLoadingMoreRef.current = false

            try {
                const response = await apiGetFixationManagers({
                    page: 1,
                    page_size: MANAGERS_PER_PAGE,
                    object_id: objectId,
                })
                if (!cancelled) {
                    setManagers(response.list || [])
                    managersPageRef.current = response.meta.current_page
                    managersHasMoreRef.current =
                        response.meta.current_page < response.meta.last_page
                }
            } catch {
                if (!cancelled) {
                    setManagers([])
                    managersPageRef.current = 1
                    managersHasMoreRef.current = false
                }
            } finally {
                if (!cancelled) {
                    setIsManagersLoading(false)
                }
            }
        }

        void loadManagers()

        return () => {
            cancelled = true
        }
    }, [isOpen, step, selectedComplex?.id])

    const handleManagersMenuScrollToBottom = useCallback(async () => {
        if (
            managersLoadingMoreRef.current ||
            !managersHasMoreRef.current ||
            isManagersLoading ||
            !selectedComplex?.id
        ) {
            return
        }

        managersLoadingMoreRef.current = true
        setIsManagersLoadingMore(true)

        const nextPage = managersPageRef.current + 1

        try {
            const response = await apiGetFixationManagers({
                page: nextPage,
                page_size: MANAGERS_PER_PAGE,
                object_id: selectedComplex.id,
            })
            const currentPage = response.meta.current_page
            const lastPage = response.meta.last_page
            const more = currentPage < lastPage

            setManagers((prev) => mergeById(prev, response.list || []))
            managersPageRef.current = currentPage
            managersHasMoreRef.current = more
        } catch (err: unknown) {
            toast.push(
                <Notification type="danger">
                    {getApiErrorMessage(
                        err,
                        'Не удалось загрузить список менеджеров',
                    )}
                </Notification>,
                { placement: 'top-center' },
            )
        } finally {
            managersLoadingMoreRef.current = false
            setIsManagersLoadingMore(false)
        }
    }, [isManagersLoading, selectedComplex?.id])

    useEffect(() => {
        if (!isOpen || initialSelectionAppliedRef.current) return
        if (!initialSelection?.complexId || complexes.length === 0) return

        const complex =
            complexes.find((item) => item.id === initialSelection.complexId) ||
            null

        if (!complex) {
            return
        }

        const apartmentFromList = initialSelection.propertyId
            ? complex.apartments.find(
                  (apartment) =>
                      apartment.id === String(initialSelection.propertyId),
              )
            : initialSelection.apartmentNumber
              ? complex.apartments.find(
                    (apartment) =>
                        apartment.number === initialSelection.apartmentNumber,
                )
              : undefined

        const apartment: FixationApartment | null =
            apartmentFromList ||
            (initialSelection.apartmentNumber || initialSelection.propertyId
                ? {
                      id: String(
                          initialSelection.propertyId ??
                              initialSelection.apartmentNumber,
                      ),
                      number:
                          initialSelection.apartmentNumber ||
                          String(initialSelection.propertyId),
                      rooms: initialSelection.rooms,
                  }
                : null)

        setSelectedComplex(complex)
        setSelectedApartment(apartment)
        setSelectedPropertyId(initialSelection.propertyId ?? null)
        setSelectedManager(null)
        setIsApartmentCheckboardCollapsed(!apartment)
        initialSelectionAppliedRef.current = true
    }, [complexes, initialSelection, isOpen])

    const complexOptions: SelectOption[] = useMemo(() => {
        const options = complexes.map((item) => ({
            value: item.id,
            label: item.name,
        }))

        if (
            selectedComplex &&
            !options.some((item) => item.value === selectedComplex.id)
        ) {
            return [
                {
                    value: selectedComplex.id,
                    label: selectedComplex.name,
                },
                ...options,
            ]
        }

        return options
    }, [complexes, selectedComplex])

    const apartmentCheckboardItems = useMemo(() => {
        const apartments = selectedComplex?.apartments ?? []

        return [...apartments].sort((a, b) => {
            const aNum = Number(a.number)
            const bNum = Number(b.number)
            const aIsNum = Number.isFinite(aNum)
            const bIsNum = Number.isFinite(bNum)

            if (aIsNum && bIsNum) return aNum - bNum
            if (aIsNum) return -1
            if (bIsNum) return 1
            return a.number.localeCompare(b.number, 'ru')
        })
    }, [selectedComplex])

    const managerOptions: SelectOption[] = useMemo(() => {
        const anyOption: SelectOption = {
            value: 'any',
            label: 'Любой',
        }

        const listOptions = managers.map((item) => ({
            value: item.id,
            label: item.fullName,
        }))

        const allOptions = [anyOption, ...listOptions]

        if (
            selectedManager &&
            selectedManager !== 'any' &&
            !allOptions.some((item) => item.value === selectedManager.id)
        ) {
            return [
                anyOption,
                {
                    value: selectedManager.id,
                    label: selectedManager.fullName,
                },
                ...listOptions,
            ]
        }

        return allOptions
    }, [managers, selectedManager])

    const selectedManagerOption = useMemo(() => {
        if (!selectedManager) {
            return null
        }

        if (selectedManager === 'any') {
            return { value: 'any', label: 'Любой' }
        }

        return (
            managerOptions.find((item) => item.value === selectedManager.id) ||
            null
        )
    }, [managerOptions, selectedManager])

    const currentStepIndex =
        step === 'client-create' ? STEP_INDEX.client : STEP_INDEX[step]
    const checkboardLabelMode: CheckboardCellLabel = 'number'

    const canProceedFromRelatives = selectedRelatives.every(
        (relative) => Boolean(relative.relation),
    )

    const canGoToStep = (index: number) => {
        if (index === 0) return true
        if (index === 1) return Boolean(selectedClient)
        if (index === 2)
            return Boolean(
                selectedClient &&
                    selectedComplex &&
                    canProceedFromAggregatorFields,
            )
        if (index === 3) {
            return Boolean(
                selectedClient &&
                    selectedComplex &&
                    canProceedFromAggregatorFields,
            )
        }
        if (index === 4) {
            return Boolean(
                selectedClient &&
                    selectedComplex &&
                    canProceedFromAggregatorFields &&
                    canProceedFromRelatives,
            )
        }
        return false
    }

    const handleFillAggregatorSelf = () => {
        setAggregatorAgentName(user.userName?.trim() || '')
        setAggregatorAgentPhone(user.phone ? formatRuPhone(user.phone) : '')
        setShowAggregatorErrors(false)
    }

    const fixationCommentPreview = useMemo(
        () =>
            buildFixationComment(
                selectedApartment,
                note,
                isAggregatorAgency
                    ? {
                          name: aggregatorAgentName,
                          phone: aggregatorAgentPhone,
                      }
                    : null,
            ),
        [
            aggregatorAgentName,
            aggregatorAgentPhone,
            isAggregatorAgency,
            note,
            selectedApartment,
        ],
    )

    const handleStepIndexChange = (index: number) => {
        if (!canGoToStep(index)) return
        setStep(STEP_BY_INDEX[index])
    }

    const handleSelectClient = (client: FixationClient) => {
        setSelectedClient(client)
        setSelectedRelatives((prev) =>
            prev.filter((relative) => relative.client.id !== client.id),
        )
        setStep('complex')
    }

    const findExistingClientByPhone = async (
        phone: string,
    ): Promise<FixationClient | null> => {
        const digits = normalizeRuPhoneDigits(phone)
        const response = await apiGetFixationClients({
            q: digits || phone,
            page: 1,
            page_size: CLIENTS_PAGE_SIZE,
        })

        return (
            response.list.find((item) => phonesMatch(item.phone, phone)) ?? null
        )
    }

    const applySelectedClient = (client: FixationClient, isNew: boolean) => {
        const nextClient: FixationClient = isNew
            ? client
            : { ...client, isNew: false }

        setSelectedClient(nextClient)
        setSelectedRelatives((prev) =>
            prev.filter((relative) => relative.client.id !== nextClient.id),
        )
        resetClientForm(emptyClientForm)
        setExistingClientConflict(null)
        setStep('complex')
        toast.push(
            <Notification type="success">
                {isNew ? 'Клиент заполнен и выбран' : 'Клиент выбран'}
            </Notification>,
            { placement: 'top-center' },
        )
    }

    const applySelectedRelative = (
        client: FixationClient,
        relation: string,
        isNew: boolean,
    ) => {
        const nextClient: FixationClient = isNew
            ? client
            : { ...client, isNew: false }

        setSelectedRelatives((prev) => [
            ...prev.filter((relative) => relative.client.id !== nextClient.id),
            { client: nextClient, relation },
        ])
        setIsCreatingRelative(false)
        resetRelativeForm(emptyRelativeForm)
        setExistingClientConflict(null)
        toast.push(
            <Notification type="success">
                {isNew ? 'Родственник добавлен' : 'Родственник выбран'}
            </Notification>,
            { placement: 'top-center' },
        )
    }

    const handleCreateClient = async (values: ClientCreateSchema) => {
        try {
            setIsCreatingClient(true)

            const existing = await findExistingClientByPhone(values.phone)
            if (existing) {
                setExistingClientConflict({
                    client: existing,
                    mode: 'client',
                })
                return
            }

            const fullName = [values.lastName, values.firstName, values.middleName]
                .map((part) => part?.trim())
                .filter(Boolean)
                .join(' ')

            applySelectedClient(
                {
                    id: `new-${Date.now()}`,
                    fullName,
                    phone: values.phone,
                    isNew: true,
                    lastName: values.lastName,
                    firstName: values.firstName,
                    secondName: values.middleName,
                    countryCode: 'RU',
                },
                true,
            )
        } catch (err: unknown) {
            toast.push(
                <Notification type="danger">
                    {getApiErrorMessage(
                        err,
                        'Не удалось проверить номер телефона',
                    )}
                </Notification>,
                { placement: 'top-center' },
            )
        } finally {
            setIsCreatingClient(false)
        }
    }

    const handleCreateRelative = async (values: RelativeCreateSchema) => {
        try {
            setIsSubmittingRelative(true)

            const existing = await findExistingClientByPhone(values.phone)
            if (existing) {
                setExistingClientConflict({
                    client: existing,
                    mode: 'relative',
                    relation: values.relation,
                })
                return
            }

            const fullName = [values.lastName, values.firstName, values.middleName]
                .map((part) => part?.trim())
                .filter(Boolean)
                .join(' ')

            applySelectedRelative(
                {
                    id: `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                    fullName,
                    phone: values.phone,
                    isNew: true,
                    lastName: values.lastName,
                    firstName: values.firstName,
                    secondName: values.middleName,
                    countryCode: 'RU',
                },
                values.relation,
                true,
            )
        } catch (err: unknown) {
            toast.push(
                <Notification type="danger">
                    {getApiErrorMessage(
                        err,
                        'Не удалось проверить номер телефона',
                    )}
                </Notification>,
                { placement: 'top-center' },
            )
        } finally {
            setIsSubmittingRelative(false)
        }
    }

    const handleConfirmExistingClient = () => {
        if (!existingClientConflict) {
            return
        }

        if (existingClientConflict.mode === 'client') {
            applySelectedClient(existingClientConflict.client, false)
            return
        }

        applySelectedRelative(
            existingClientConflict.client,
            existingClientConflict.relation || '',
            false,
        )
    }

    const handleDismissExistingClient = () => {
        setExistingClientConflict(null)
    }

    const regionOptions: SelectOption[] = useMemo(
        () =>
            regions.map((item) => ({
                value: item.value,
                label: item.name,
            })),
        [regions],
    )

    const handleRegionChange = (option: SelectOption | null) => {
        const nextRegion = option?.value || ''
        setSelectedRegion(nextRegion)
        setSelectedComplex(null)
        setSelectedApartment(null)
        setSelectedPropertyId(null)
        setSelectedManager(null)
        setIsApartmentCheckboardCollapsed(true)
        setIsCheckboardFullscreen(false)
        setComplexes([])
        complexesPageRef.current = 1
        complexesHasMoreRef.current = false
        complexesLoadingMoreRef.current = false
        // Keep initial selection applied so preselected house is not re-injected
        // after the user manually changes region.
        initialSelectionAppliedRef.current = true
    }

    const handleComplexChange = (option: SelectOption | null) => {
        const complex =
            complexes.find((item) => item.id === option?.value) || null
        setSelectedComplex(complex)
        setSelectedApartment(null)
        setSelectedPropertyId(null)
        setSelectedManager(null)
        setIsApartmentCheckboardCollapsed(true)
        setIsCheckboardFullscreen(false)
    }

    const shouldLoadCheckboard =
        Boolean(selectedComplex?.id) &&
        (!isApartmentCheckboardCollapsed || isCheckboardFullscreen)

    const [selectedComplexCheckboard, setSelectedComplexCheckboard] =
        useState<CheckboardBuilding | null>(null)
    const [isCheckboardLoading, setIsCheckboardLoading] = useState(false)

    useEffect(() => {
        if (!shouldLoadCheckboard || !selectedComplex?.id) {
            setSelectedComplexCheckboard(null)
            setIsCheckboardLoading(false)
            return
        }

        let cancelled = false
        setIsCheckboardLoading(true)

        void apiGetCheckboard(selectedComplex.id)
            .then((response) => {
                if (!cancelled) setSelectedComplexCheckboard(response)
            })
            .catch(() => {
                if (!cancelled) setSelectedComplexCheckboard(null)
            })
            .finally(() => {
                if (!cancelled) setIsCheckboardLoading(false)
            })

        return () => {
            cancelled = true
        }
    }, [shouldLoadCheckboard, selectedComplex?.id])

    const checkboardStatuses = useMemo(
        () =>
            selectedComplexCheckboard
                ? collectStatuses(selectedComplexCheckboard)
                : [],
        [selectedComplexCheckboard],
    )

    const openCheckboardFullscreen = () => {
        setIsApartmentCheckboardCollapsed(false)
        setIsCheckboardFullscreen(true)
    }

    useEffect(() => {
        if (!selectedComplexCheckboard || !selectedApartment) {
            if (!selectedApartment) setSelectedPropertyId(null)
            return
        }

        const properties = selectedComplexCheckboard.sections.flatMap(
            (section) =>
                Array.isArray(section.properties)
                    ? section.properties
                    : Object.values(section.properties).flat(),
        )

        const matchingProperty =
            properties.find(
                (property) => String(property.id) === selectedApartment.id,
            ) ?? null

        setSelectedPropertyId(matchingProperty?.id ?? null)
    }, [selectedApartment, selectedComplexCheckboard])

    const isCheckboardPropertySelectable = useCallback(
        (property: CheckboardProperty) => {
            const baseStatus = property.status.base_status
            return baseStatus !== 30 && baseStatus !== 40
        },
        [],
    )

    const handleCheckboardPropertySelect = (propertyId: number) => {
        if (!selectedComplexCheckboard) return

        const property = findBuildingPropertyById(
            selectedComplexCheckboard,
            propertyId,
        )
        if (!property) return

        const baseStatus = property.status.base_status
        if (baseStatus === 30 || baseStatus === 40) return

        setSelectedPropertyId(propertyId)
        setSelectedApartment({
            id: String(property.id),
            number: property.number,
            rooms: property.rooms_count || undefined,
        })
    }

    const clearPremiseSelection = () => {
        setSelectedApartment(null)
        setSelectedPropertyId(null)
    }

    const toClientOption = useCallback(
        (client: FixationClient): ClientSelectOption => ({
            value: client.id,
            label: `${client.fullName} · ${client.phone}`,
            client,
        }),
        [],
    )

    const loadRelativeOptions = useMemo(() => {
        const excludedIds = new Set([
            ...(selectedClient ? [selectedClient.id] : []),
            ...selectedRelatives.map((relative) => relative.client.id),
        ])

        const fetchOptions = async (inputValue: string) => {
            const response = await apiGetFixationClients({
                q: inputValue.trim() || undefined,
                page: 1,
                page_size: 20,
            })

            return response.list
                .filter((client) => !excludedIds.has(client.id))
                .map(toClientOption)
        }

        return debounce(
            (
                inputValue: string,
                callback: (options: ClientSelectOption[]) => void,
            ) => {
                void fetchOptions(inputValue).then(callback)
            },
            300,
        )
    }, [selectedClient, selectedRelatives, toClientOption])

    useEffect(() => {
        return () => {
            loadRelativeOptions.cancel()
        }
    }, [loadRelativeOptions])

    const kinshipSelectOptions: SelectOption[] = useMemo(
        () =>
            fixationKinshipOptions.map((item) => ({
                value: item.value,
                label: item.label,
            })),
        [],
    )

    const handleAddRelative = (option: ClientSelectOption | null) => {
        if (!option?.client) return

        setSelectedRelatives((prev) => {
            if (prev.some((item) => item.client.id === option.client.id)) {
                return prev
            }

            return [...prev, { client: option.client, relation: '' }]
        })
    }

    const handleRemoveRelative = (clientId: string) => {
        setSelectedRelatives((prev) =>
            prev.filter((relative) => relative.client.id !== clientId),
        )
    }

    const relativesSummary = useMemo(() => {
        if (selectedRelatives.length === 0) return ''
        return selectedRelatives
            .map(
                (relative) =>
                    `${relative.client.fullName} (${formatFixationKinship(relative.relation)})`,
            )
            .join(', ')
    }, [selectedRelatives])

    const hasPreferences = Boolean(
        desiredArea ||
            desiredRooms ||
            paymentFormat ||
            budget.trim() ||
            meetingDate,
    )
    const hasComment = Boolean(fixationCommentPreview?.trim())
    const preferencesSummary = useMemo(() => {
        const parts: string[] = []

        if (desiredArea) {
            parts.push(
                `Площадь: ${
                    desiredAreaOptions.find((item) => item.value === desiredArea)
                        ?.label
                } м²`,
            )
        }
        if (desiredRooms) {
            parts.push(
                `Комнат: ${
                    desiredRoomsOptions.find(
                        (item) => item.value === desiredRooms,
                    )?.label
                }`,
            )
        }
        if (paymentFormat) {
            parts.push(
                `Оплата: ${
                    paymentFormatOptions.find(
                        (item) => item.value === paymentFormat,
                    )?.label
                }`,
            )
        }
        if (budget.trim()) {
            parts.push(`Бюджет: ${formatBudgetValue(budget)} ₽`)
        }
        if (meetingDate) {
            parts.push(`Встреча: ${formatYMDToDMY(meetingDate)}`)
        }

        return parts.join('\n')
    }, [
        budget,
        desiredArea,
        desiredRooms,
        meetingDate,
        paymentFormat,
    ])

    const propertySubtitle = useMemo(() => {
        const parts: string[] = []
        const address = selectedComplex?.address?.trim()

        if (address && address !== '—') {
            parts.push(address)
        }

        if (selectedApartment) {
            parts.push(formatSelectedPremiseLabel(selectedApartment))
        } else if (selectedComplex) {
            parts.push('Помещение не указано')
        }

        return parts.length > 0 ? parts.join(' · ') : undefined
    }, [selectedApartment, selectedComplex])

    const handleCreateFixation = async () => {
        if (!selectedClient || !selectedComplex) return
        if (!canProceedFromAggregatorFields) {
            setShowAggregatorErrors(true)
            setStep('complex')
            return
        }

        try {
            setIsSubmitting(true)
            const fixationResponse = await apiCreateFixation({
                objectId: Number(selectedComplex.id),
                ...(selectedManager && selectedManager !== 'any'
                    ? { managerId: Number(selectedManager.id) }
                    : {}),
                ...(selectedClient.isNew
                    ? { client: selectedClient }
                    : { clientId: Number(selectedClient.id) }),
                note: fixationCommentPreview,
                desiredArea: desiredArea || undefined,
                desiredRooms: desiredRooms || undefined,
                paymentFormat: paymentFormat || undefined,
                budget: budget.trim() || undefined,
                meetingDate: meetingDate ? formatYMDToDMY(meetingDate) : undefined,
                ...(isAggregatorAgency
                    ? {
                          agentName: aggregatorAgentName.trim(),
                          agentPhone: aggregatorAgentPhone,
                      }
                    : {}),
            })

            const fixationId =
                fixationResponse?.data?.id ||
                (fixationResponse as unknown as { id?: string })?.id

            if (fixationId && selectedRelatives.length > 0) {
                try {
                    const relatedClientsToAttach: {
                        client_id: number
                        relation: number
                    }[] = []

                    for (const relative of selectedRelatives) {
                        let clientId: number | null = null

                        if (relative.client.isNew) {
                            // First create new client via API to get their ID
                            const createdClient = await apiCreateFixationClient(
                                {
                                    firstName:
                                        relative.client.firstName?.trim() ||
                                        relative.client.fullName,
                                    lastName:
                                        relative.client.lastName?.trim() || '',
                                    middleName:
                                        relative.client.secondName?.trim() ||
                                        undefined,
                                    phone: relative.client.phone,
                                },
                            )
                            clientId = Number(createdClient.id)
                        } else {
                            clientId = Number(relative.client.id)
                        }

                        if (clientId && !isNaN(clientId) && relative.relation) {
                            relatedClientsToAttach.push({
                                client_id: clientId,
                                relation: Number(relative.relation),
                            })
                        }
                    }

                    if (relatedClientsToAttach.length > 0) {
                        await apiSetRelatedClientsForFixation({
                            fixationId: String(fixationId),
                            clients: relatedClientsToAttach,
                        })
                    }
                } catch {
                    toast.push(
                        <Notification type="warning">
                            Фиксация создана, но не удалось прикрепить родственников
                        </Notification>,
                        { placement: 'top-center' },
                    )
                    onSuccess?.()
                    onClose()
                    return
                }
            }

            toast.push(
                <Notification type="success">Фиксация создана</Notification>,
                { placement: 'top-center' },
            )
            onSuccess?.()
            onClose()
        } catch (err: unknown) {
            toast.push(
                <Notification type="danger">
                    {getApiErrorMessage(err, 'Не удалось создать фиксацию')}
                </Notification>,
                { placement: 'top-center' },
            )
        } finally {
            setIsSubmitting(false)
        }
    }

    const meta =
        step === 'client-create'
            ? {
                  title: 'Создать клиента',
                  description:
                      'Заполните данные — клиент будет создан вместе с фиксацией',
              }
            : STEP_META[step]

    const isClientStep = step === 'client' || step === 'client-create'

    return (
        <>
            <Dialog
                isOpen={isOpen}
                width={isMobile ? undefined : 820}
                height={
                    isMobile
                        ? '100dvh'
                        : isClientStep
                          ? 'min(90vh, calc(100dvh - 8rem))'
                          : undefined
                }
                className={classNames(
                    isMobile
                        ? '!m-0 !p-0 !h-[100dvh] !max-h-[100dvh] !w-full !max-w-full !inset-0'
                        : 'max-h-[calc(100dvh-8rem)]',
                )}
                overlayClassName={isMobile ? '!p-0' : undefined}
                style={
                    isMobile
                        ? {
                              content: {
                                  position: 'fixed',
                                  inset: 0,
                                  top: 0,
                                  left: 0,
                                  right: 0,
                                  bottom: 0,
                                  width: '100vw',
                                  height: '100dvh',
                                  maxHeight: '100dvh',
                                  maxWidth: '100vw',
                                  margin: 0,
                                  padding: 0,
                                  transform: 'none',
                                  borderRadius: 0,
                              },
                          }
                        : {
                              content: {
                                  position: 'fixed',
                                  inset: 'unset',
                                  top: '50%',
                                  left: '50%',
                                  margin: 0,
                                  transform: 'translate(-50%, -50%)',
                              },
                          }
                }
                onClose={onClose}
                onRequestClose={onClose}
                contentClassName={classNames(
                    'flex min-h-0 flex-col overflow-hidden',
                    isMobile
                        ? '!h-[100dvh] !max-h-[100dvh] !rounded-none !p-4 !w-full !max-w-full !mx-0 !my-0'
                        : '!p-4 sm:!p-6 !my-0 !mx-0 sm:!mx-auto max-h-[calc(100dvh-8rem)] rounded-2xl',
                    (isClientStep || isMobile) && 'h-full',
                )}
            >
                <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">
                    <div className="shrink-0 pr-10 sm:pr-12">
                        <Steps
                            className="mb-2 min-w-0 sm:mb-4 [&_.step-item-content]:hidden sm:[&_.step-item-content]:block [&_.step-item-icon]:!h-7 [&_.step-item-icon]:!min-w-7 [&_.step-item-icon]:!w-7 [&_.step-item-icon]:!text-xs sm:[&_.step-item-icon]:!h-9 sm:[&_.step-item-icon]:!min-w-9 sm:[&_.step-item-icon]:!w-9 sm:[&_.step-item-icon]:!text-base [&_.step-connect]:!ml-0 sm:[&_.step-connect]:!hidden sm:!justify-between sm:[&_.step-item]:!max-w-none sm:[&_.step-item]:!flex-none sm:[&_.step-item]:!basis-auto sm:[&_.step-item-content]:!ml-2 sm:[&_.step-item-content]:!overflow-visible sm:[&_.step-item-title]:!overflow-visible"
                            current={currentStepIndex}
                            isStepEnabled={canGoToStep}
                            onChange={handleStepIndexChange}
                        >
                            <Steps.Item title="Клиент" />
                            <Steps.Item title="Дом" />
                            <Steps.Item title="Предпочтения" />
                            <Steps.Item title="Родственники" />
                            <Steps.Item title="Итог" />
                        </Steps>
                        <h5 className="mb-0.5 text-base font-semibold sm:text-lg">
                            {meta.title}
                        </h5>
                        <p className="text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
                            {meta.description}
                        </p>
                    </div>

                    <div
                        ref={contentScrollRef}
                        className={classNames(
                            'min-h-0 flex-1',
                            step === 'client'
                                ? 'flex flex-col overflow-hidden'
                                : 'overflow-y-auto overscroll-contain px-0.5 sm:px-1',
                        )}
                        onScroll={(event) => {
                            if (event.target !== event.currentTarget) return

                            if (!isSelectControlFocused()) {
                                selectMenuScrollAnchorRef.current = null
                                return
                            }

                            const scrollTop = event.currentTarget.scrollTop

                            if (selectMenuScrollAnchorRef.current === null) {
                                selectMenuScrollAnchorRef.current = scrollTop
                                return
                            }

                            if (
                                Math.abs(
                                    scrollTop -
                                        selectMenuScrollAnchorRef.current,
                                ) >= SELECT_MENU_CLOSE_SCROLL_PX
                            ) {
                                closeOpenSelectMenus()
                                selectMenuScrollAnchorRef.current = null
                            }
                        }}
                    >
                        {step === 'client-create' ? (
                            <Form onSubmit={handleClientSubmit(handleCreateClient)}>
                                <div className="grid gap-y-3 md:grid-cols-3 md:gap-x-4 md:gap-y-3">
                                    <FormItem
                                        asterisk
                                        label="Фамилия"
                                        invalid={Boolean(clientErrors.lastName)}
                                        errorMessage={
                                            clientErrors.lastName?.message
                                        }
                                    >
                                        <Controller
                                            name="lastName"
                                            control={clientControl}
                                            render={({ field }) => (
                                                <Input
                                                    placeholder="Иванов"
                                                    autoComplete="family-name"
                                                    {...field}
                                                    onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                    onPaste={handleClientNamePaste}
                                                    onBlur={(e) => {
                                                        const normalized = normalizeHumanName(e.target.value)
                                                        if (normalized !== e.target.value) field.onChange(normalized)
                                                        field.onBlur()
                                                    }}
                                                />
                                            )}
                                        />
                                    </FormItem>
                                    <FormItem
                                        asterisk
                                        label="Имя"
                                        invalid={Boolean(clientErrors.firstName)}
                                        errorMessage={
                                            clientErrors.firstName?.message
                                        }
                                    >
                                        <Controller
                                            name="firstName"
                                            control={clientControl}
                                            render={({ field }) => (
                                                <Input
                                                    placeholder="Иван"
                                                    autoComplete="given-name"
                                                    {...field}
                                                    onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                    onPaste={handleClientNamePaste}
                                                    onBlur={(e) => {
                                                        const normalized = normalizeHumanName(e.target.value)
                                                        if (normalized !== e.target.value) field.onChange(normalized)
                                                        field.onBlur()
                                                    }}
                                                />
                                            )}
                                        />
                                    </FormItem>
                                    <FormItem
                                        label="Отчество"
                                        invalid={Boolean(
                                            clientErrors.middleName,
                                        )}
                                        errorMessage={
                                            clientErrors.middleName?.message
                                        }
                                    >
                                        <Controller
                                            name="middleName"
                                            control={clientControl}
                                            render={({ field }) => (
                                                <Input
                                                    placeholder="Иванович"
                                                    autoComplete="additional-name"
                                                    {...field}
                                                    onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                    onPaste={handleClientNamePaste}
                                                    onBlur={(e) => {
                                                        const normalized = normalizeHumanName(e.target.value)
                                                        if (normalized !== e.target.value) field.onChange(normalized)
                                                        field.onBlur()
                                                    }}
                                                />
                                            )}
                                        />
                                    </FormItem>
                                </div>
                                <FormItem
                                    asterisk
                                    label="Телефон"
                                    className="mt-1"
                                    invalid={Boolean(clientErrors.phone)}
                                    errorMessage={clientErrors.phone?.message}
                                >
                                    <Controller
                                        name="phone"
                                        control={clientControl}
                                        render={({ field }) => (
                                            <PhoneInput
                                                value={field.value ?? ''}
                                                onBlur={field.onBlur}
                                                onChange={field.onChange}
                                            />
                                        )}
                                    />
                                </FormItem>
                                <FormItem
                                    className="mt-1 overflow-visible"
                                    invalid={Boolean(
                                        clientErrors.personalDataConsent,
                                    )}
                                    errorMessage={
                                        clientErrors.personalDataConsent
                                            ?.message
                                    }
                                >
                                    <Controller
                                        name="personalDataConsent"
                                        control={clientControl}
                                        render={({ field }) => (
                                            <Checkbox
                                                className="flex w-full min-w-0 !items-start gap-2.5 ps-1 [&>.checkbox-wrapper]:mt-0.5"
                                                checked={field.value}
                                                checkboxClass={
                                                    clientErrors.personalDataConsent
                                                        ? 'text-error ring-error border-error'
                                                        : undefined
                                                }
                                                onChange={(checked) =>
                                                    field.onChange(
                                                        Boolean(checked),
                                                    )
                                                }
                                            >
                                                <span className="min-w-0 flex-1 text-sm font-normal leading-snug text-gray-700 dark:text-gray-300">
                                                    {
                                                        CLIENT_PERSONAL_DATA_CONSENT_TEXT
                                                    }
                                                </span>
                                            </Checkbox>
                                        )}
                                    />
                                </FormItem>
                                <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                                    <Button
                                        type="button"
                                        className="w-full sm:w-auto"
                                        onClick={() => setStep('client')}
                                    >
                                        Назад к списку
                                    </Button>
                                    <Button
                                        variant="solid"
                                        type="submit"
                                        className="w-full sm:w-auto"
                                        loading={isCreatingClient}
                                        disabled={!isClientFormValid}
                                    >
                                        Создать и выбрать
                                    </Button>
                                </div>
                            </Form>
                        ) : null}

                        {step === 'client' ? (
                            !hasClientsLoaded && isClientsLoading ? (
                                <div className="flex h-full min-h-48 flex-1 items-center justify-center text-sm text-gray-500">
                                    Загрузка клиентов...
                                </div>
                            ) : (
                                <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
                                    <div className="shrink-0 border-b border-gray-200 p-2.5 sm:px-4 sm:py-3 dark:border-gray-700">
                                        <div className="flex items-center gap-2">
                                            <div className="min-w-0 flex-1">
                                                <Input
                                                    placeholder="Поиск по телефону или ФИО"
                                                    value={clientPhoneQuery}
                                                    suffix={
                                                        <CloseButton
                                                            resetDefaultClass
                                                            className={classNames(
                                                                'text-base text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 outline-none focus:outline-none focus:ring-0',
                                                                !clientPhoneQuery &&
                                                                    'invisible pointer-events-none',
                                                            )}
                                                            onClick={() => {
                                                                setClientPhoneQuery('')
                                                                setClientSearchQuery('')
                                                                setClientsPageIndex(1)
                                                            }}
                                                        />
                                                    }
                                                    onChange={(e) => {
                                                        setClientPhoneQuery(
                                                            e.target.value,
                                                        )
                                                        setClientsPageIndex(1)
                                                    }}
                                                />
                                            </div>
                                            <Button
                                                type="button"
                                                variant="solid"
                                                className="shrink-0 flex items-center justify-center px-3 sm:px-4"
                                                icon={<TbPlus className="text-lg" />}
                                                title="Создать клиента"
                                                aria-label="Создать клиента"
                                                onClick={() =>
                                                    setStep('client-create')
                                                }
                                            >
                                                <span className="hidden sm:inline ml-1">
                                                    Создать клиента
                                                </span>
                                            </Button>
                                        </div>
                                    </div>

                                    <div
                                        ref={clientsTableScrollRef}
                                        className={classNames(
                                            'min-h-0 flex-1 overflow-y-auto',
                                            isClientsLoading && 'opacity-60',
                                        )}
                                    >
                                        <Table overflow={false}>
                                            <THead>
                                                <Tr>
                                                    <Th className="sticky top-0 z-10 bg-white dark:bg-gray-800">
                                                        Клиент
                                                    </Th>
                                                    <Th className="sticky top-0 z-10 bg-white dark:bg-gray-800">
                                                        Телефон
                                                    </Th>
                                                </Tr>
                                            </THead>
                                            <TBody>
                                                {orderedClients.length === 0 ? (
                                                    <Tr>
                                                        <Td colSpan={2}>
                                                            <div className="flex flex-col items-center py-8 text-center">
                                                                <TbUsers className="mb-2 text-2xl text-primary" />
                                                                <p className="font-medium">
                                                                    Клиенты не найдены
                                                                </p>
                                                            </div>
                                                        </Td>
                                                    </Tr>
                                                ) : (
                                                    orderedClients.map(
                                                        (client) => {
                                                            const isSelected =
                                                                selectedClient?.id ===
                                                                client.id
                                                            return (
                                                                <Tr
                                                                    key={
                                                                        client.id
                                                                    }
                                                                    className={classNames(
                                                                        'cursor-pointer transition-colors hover:bg-primary/5 dark:hover:bg-primary/10',
                                                                        isSelected &&
                                                                            SELECTED_ROW_CLASS,
                                                                    )}
                                                                    onClick={() =>
                                                                        handleSelectClient(
                                                                            client,
                                                                        )
                                                                    }
                                                                >
                                                                    <Td>
                                                                        <span className="font-medium">
                                                                            {
                                                                                client.fullName
                                                                            }
                                                                        </span>
                                                                    </Td>
                                                                    <Td>
                                                                        {
                                                                            client.phone
                                                                        }
                                                                    </Td>
                                                                </Tr>
                                                            )
                                                        },
                                                    )
                                                )}
                                            </TBody>
                                        </Table>
                                    </div>

                                    <div className="flex shrink-0 border-t border-gray-200 p-2.5 sm:px-4 sm:py-3 dark:border-gray-700">
                                        <div>
                                            <Pagination
                                                pageSize={clientsPageSize}
                                                currentPage={clientsPageIndex}
                                                total={clientsTotal}
                                                pagerCount={5}
                                                onChange={setClientsPageIndex}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )
                        ) : null}

                        {step === 'complex' ? (
                            <div
                                className={classNames(
                                    'grid min-w-0 gap-4',
                                    isComplexesLoading && 'opacity-60',
                                )}
                            >
                                <FormItem asterisk label="Регион">
                                    <Select
                                        {...selectMenuProps}
                                        isLoading={isRegionsLoading}
                                        placeholder={
                                            isRegionsLoading
                                                ? 'Загрузка регионов...'
                                                : 'Выберите регион'
                                        }
                                        options={regionOptions}
                                        value={
                                            regionOptions.find(
                                                (item) =>
                                                    item.value ===
                                                    selectedRegion,
                                            ) || null
                                        }
                                        onChange={(option) =>
                                            handleRegionChange(
                                                option as SelectOption | null,
                                            )
                                        }
                                    />
                                </FormItem>
                                <FormItem asterisk label="Дом">
                                    <Select
                                        {...selectMenuProps}
                                        isDisabled={!selectedRegion}
                                        isLoading={isComplexesLoading}
                                        placeholder={
                                            !selectedRegion
                                                ? 'Сначала выберите регион'
                                                : isComplexesLoading
                                                  ? 'Загрузка домов...'
                                                  : 'Выберите дом'
                                        }
                                        options={complexOptions}
                                        value={
                                            complexOptions.find(
                                                (item) =>
                                                    item.value ===
                                                    selectedComplex?.id,
                                            ) || null
                                        }
                                        components={{
                                            MenuList: InfiniteSelectMenuList,
                                        }}
                                        onMenuScrollToBottom={() => {
                                            void handleComplexesMenuScrollToBottom()
                                        }}
                                        onChange={(option) =>
                                            handleComplexChange(
                                                option as SelectOption | null,
                                            )
                                        }
                                        {...({
                                            isLoadingMore:
                                                isComplexesLoadingMore,
                                        } satisfies InfiniteSelectProps)}
                                    />
                                </FormItem>
                                {isAggregatorAgency ? (
                                    <div className="grid gap-4 md:grid-cols-2">
                                        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-2">
                                            <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                                                Агент (для кого фиксация)
                                            </p>
                                            <Button
                                                type="button"
                                                size="sm"
                                                onClick={handleFillAggregatorSelf}
                                            >
                                                Указать себя
                                            </Button>
                                        </div>
                                        <FormItem
                                            asterisk
                                            label="Имя агента"
                                            invalid={
                                                showAggregatorErrors &&
                                                !aggregatorAgentName.trim()
                                            }
                                            errorMessage={
                                                showAggregatorErrors &&
                                                !aggregatorAgentName.trim()
                                                    ? 'Введите имя агента'
                                                    : undefined
                                            }
                                        >
                                            <Input
                                                placeholder="Имя агента"
                                                value={aggregatorAgentName}
                                                onChange={(e) =>
                                                    setAggregatorAgentName(
                                                        e.target.value,
                                                    )
                                                }
                                            />
                                        </FormItem>
                                        <FormItem
                                            asterisk
                                            label="Телефон агента"
                                            invalid={
                                                showAggregatorErrors &&
                                                !RU_PHONE_REGEX.test(
                                                    aggregatorAgentPhone,
                                                )
                                            }
                                            errorMessage={
                                                showAggregatorErrors &&
                                                !RU_PHONE_REGEX.test(
                                                    aggregatorAgentPhone,
                                                )
                                                    ? 'Введите номер телефона'
                                                    : undefined
                                            }
                                        >
                                            <PhoneInput
                                                value={aggregatorAgentPhone}
                                                onChange={
                                                    setAggregatorAgentPhone
                                                }
                                            />
                                        </FormItem>
                                    </div>
                                ) : null}
                                <FormItem label="Менеджер (необязательно)">
                                    <Select
                                        {...selectMenuProps}
                                        isClearable
                                        isLoading={isManagersLoading}
                                        isDisabled={!selectedComplex}
                                        placeholder={
                                            isManagersLoading
                                                ? 'Загрузка менеджеров...'
                                                : 'Назначить менеджера автоматически'
                                        }
                                        options={managerOptions}
                                        value={selectedManagerOption}
                                        components={{
                                            MenuList: InfiniteSelectMenuList,
                                        }}
                                        onMenuScrollToBottom={() => {
                                            void handleManagersMenuScrollToBottom()
                                        }}
                                        onChange={(option) => {
                                            const value = (
                                                option as SelectOption | null
                                            )?.value

                                            if (!value) {
                                                setSelectedManager(null)
                                                return
                                            }

                                            if (value === 'any') {
                                                setSelectedManager('any')
                                                return
                                            }

                                            const manager =
                                                managers.find(
                                                    (item) =>
                                                        item.id === value,
                                                ) || null
                                            setSelectedManager(manager)
                                        }}
                                        {...({
                                            isLoadingMore:
                                                isManagersLoadingMore,
                                        } satisfies InfiniteSelectProps)}
                                    />
                                </FormItem>
                                {WIZARD_EXTENDED_FIELDS_ENABLED ? (
                                    <FormItem
                                        className="min-w-0"
                                        label="Помещение (необязательно)"
                                    >
                                        {!selectedComplex ? (
                                            <div className="rounded-xl border border-dashed border-gray-300 p-3 text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">
                                                Сначала выберите дом
                                            </div>
                                        ) : isCheckboardLoading ? (
                                            <div className="rounded-xl border border-dashed border-gray-300 p-3 text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">
                                                Загрузка шахматки...
                                            </div>
                                        ) : !isApartmentCheckboardCollapsed &&
                                          !selectedComplexCheckboard ? (
                                            <div className="rounded-xl border border-dashed border-gray-300 p-3 text-sm text-gray-500 dark:border-gray-600 dark:text-gray-400">
                                                Не удалось загрузить шахматку для
                                                выбранного дома
                                            </div>
                                        ) : (
                                            <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                                                <div className="flex items-start gap-2">
                                                    <button
                                                        type="button"
                                                        className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                                                        onClick={() =>
                                                            setIsApartmentCheckboardCollapsed(
                                                                (prev) => !prev,
                                                            )
                                                        }
                                                    >
                                                        <div className="min-w-0">
                                                            <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                                                                Выбор помещения на
                                                                шахматке
                                                            </p>
                                                            {selectedApartment ? (
                                                                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                                                                    {formatSelectedPremiseLabel(
                                                                        selectedApartment,
                                                                    )}
                                                                </p>
                                                            ) : null}
                                                        </div>
                                                        <HiChevronDown
                                                            className={classNames(
                                                                'shrink-0 text-xl text-gray-400 transition-transform',
                                                                !isApartmentCheckboardCollapsed &&
                                                                    'rotate-180',
                                                            )}
                                                        />
                                                    </button>
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        className="shrink-0"
                                                        icon={
                                                            <TbArrowsMaximize />
                                                        }
                                                        onClick={
                                                            openCheckboardFullscreen
                                                        }
                                                    >
                                                        <span className="hidden sm:inline">
                                                            На весь экран
                                                        </span>
                                                    </Button>
                                                </div>

                                                {!isApartmentCheckboardCollapsed ? (
                                                    <>
                                                        <div className="mt-3 mb-3">
                                                            <PremiseSelectionControls
                                                                selectedApartment={
                                                                    selectedApartment
                                                                }
                                                                onClearSelection={
                                                                    clearPremiseSelection
                                                                }
                                                            />
                                                        </div>

                                                        {checkboardStatuses.length >
                                                        0 ? (
                                                            <div className="mb-3">
                                                                <CheckboardLegend
                                                                    statuses={
                                                                        checkboardStatuses
                                                                    }
                                                                />
                                                            </div>
                                                        ) : null}

                                                        <div className="checkboard-scroll min-w-0 w-full max-w-full touch-pan-x overflow-x-auto overflow-y-visible rounded-lg border border-gray-200 p-2 dark:border-gray-700">
                                                            {selectedComplexCheckboard ? (
                                                                <CheckboardClassic
                                                                    building={
                                                                        selectedComplexCheckboard
                                                                    }
                                                                    labelMode={
                                                                        checkboardLabelMode
                                                                    }
                                                                    selectedPropertyId={
                                                                        selectedPropertyId
                                                                    }
                                                                    isPropertySelectable={
                                                                        isCheckboardPropertySelectable
                                                                    }
                                                                    onPropertySelect={
                                                                        handleCheckboardPropertySelect
                                                                    }
                                                                />
                                                            ) : null}
                                                        </div>
                                                    </>
                                                ) : null}
                                            </div>
                                        )}
                                    </FormItem>
                                ) : null}
                            </div>
                        ) : null}

                        {WIZARD_EXTENDED_FIELDS_ENABLED && step === 'note' ? (
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="md:col-span-2">
                                    <FormItem label="Комментарий (необязательно)">
                                        <Input
                                            textArea
                                            rows={4}
                                            className="max-h-40 resize-none overflow-y-auto"
                                            placeholder="Комментарий"
                                            value={note}
                                            onChange={(e) =>
                                                setNote(e.target.value)
                                            }
                                        />
                                    </FormItem>
                                </div>

                                <FormItem label="Желаемая площадь от, м² (необязательно)">
                                    <Select
                                        {...selectMenuProps}
                                        isClearable
                                        placeholder="Выберите диапазон"
                                        options={desiredAreaOptions}
                                        value={
                                            desiredAreaOptions.find(
                                                (o) => o.value === desiredArea,
                                            ) || null
                                        }
                                        onChange={(option) =>
                                            setDesiredArea(
                                                (
                                                    option as SelectOption | null
                                                )?.value || '',
                                            )
                                        }
                                    />
                                </FormItem>

                                <FormItem label="Кол-во комнат (необязательно)">
                                    <Select
                                        {...selectMenuProps}
                                        isClearable
                                        placeholder="Выберите вариант"
                                        options={desiredRoomsOptions}
                                        value={
                                            desiredRoomsOptions.find(
                                                (o) =>
                                                    o.value === desiredRooms,
                                            ) || null
                                        }
                                        onChange={(option) =>
                                            setDesiredRooms(
                                                (
                                                    option as SelectOption | null
                                                )?.value || '',
                                            )
                                        }
                                    />
                                </FormItem>

                                <FormItem label="Формат оплаты (необязательно)">
                                    <Select
                                        {...selectMenuProps}
                                        isClearable
                                        placeholder="Выберите вариант"
                                        options={paymentFormatOptions}
                                        value={
                                            paymentFormatOptions.find(
                                                (o) =>
                                                    o.value === paymentFormat,
                                            ) || null
                                        }
                                        onChange={(option) =>
                                            setPaymentFormat(
                                                (
                                                    option as SelectOption | null
                                                )?.value || '',
                                            )
                                        }
                                    />
                                </FormItem>

                                <FormItem label="Бюджет, ₽ (необязательно)">
                                    <Input
                                        type="text"
                                        inputMode="numeric"
                                        placeholder="Укажите бюджет"
                                        value={formatBudgetValue(budget)}
                                        onChange={(e) =>
                                            setBudget(
                                                e.target.value.replace(
                                                    /\D/g,
                                                    '',
                                                ),
                                            )
                                        }
                                    />
                                </FormItem>

                                <FormItem
                                    className="md:col-span-2"
                                    label="Планируемая дата встречи (необязательно)"
                                >
                                    <DatePicker
                                        placeholder="Выберите дату"
                                        locale="ru"
                                        inputFormat="DD.MM.YYYY"
                                        value={
                                            meetingDate
                                                ? new Date(meetingDate)
                                                : null
                                        }
                                        onChange={(date) =>
                                            setMeetingDate(
                                                date ? formatYMD(date) : '',
                                            )
                                        }
                                    />
                                </FormItem>
                            </div>
                        ) : null}

                        {WIZARD_EXTENDED_FIELDS_ENABLED && step === 'relatives' ? (
                            <div className="space-y-4">
                                {!isCreatingRelative ? (
                                    <div className="space-y-3 rounded-xl border border-gray-200 p-3.5 sm:p-4 dark:border-gray-700">
                                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                            <div>
                                                <h6 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                                                    Добавить родственника
                                                </h6>
                                                <p className="text-xs text-gray-500 dark:text-gray-400">
                                                    Найдите существующего клиента или создайте нового
                                                </p>
                                            </div>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="default"
                                                icon={<TbPlus />}
                                                onClick={() =>
                                                    setIsCreatingRelative(true)
                                                }
                                            >
                                                Создать нового родственника
                                            </Button>
                                        </div>

                                        <FormItem
                                            label="Поиск существующего клиента"
                                            className="!mb-0"
                                        >
                                            <Select
                                                {...selectMenuProps}
                                                key={[
                                                    selectedClient?.id ||
                                                        'none',
                                                    ...selectedRelatives.map(
                                                        (relative) =>
                                                            relative.client.id,
                                                    ),
                                                ].join('-')}
                                                componentAs={AsyncSelect}
                                                components={
                                                    relativeOptionComponents
                                                }
                                                defaultOptions
                                                cacheOptions={false}
                                                isClearable={false}
                                                isSearchable
                                                controlShouldRenderValue={false}
                                                hideSelectedOptions
                                                placeholder="Найти клиента по ФИО или телефону"
                                                loadOptions={
                                                    loadRelativeOptions
                                                }
                                                value={null}
                                                onChange={(option) =>
                                                    handleAddRelative(
                                                        option as ClientSelectOption | null,
                                                    )
                                                }
                                                noOptionsMessage={({
                                                    inputValue,
                                                }) =>
                                                    inputValue
                                                        ? 'Клиенты не найдены'
                                                        : 'Начните вводить ФИО или телефон'
                                                }
                                                loadingMessage={() =>
                                                    'Поиск...'
                                                }
                                            />
                                        </FormItem>
                                    </div>
                                ) : (
                                    <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 dark:border-primary/40 dark:bg-primary/10">
                                        <div className="mb-3 flex items-center justify-between">
                                            <h6 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                                                Новый родственник
                                            </h6>
                                            <Button
                                                type="button"
                                                size="xs"
                                                variant="plain"
                                                onClick={() => {
                                                    setIsCreatingRelative(false)
                                                    resetRelativeForm(
                                                        emptyRelativeForm,
                                                    )
                                                }}
                                            >
                                                Отмена
                                            </Button>
                                        </div>
                                        <Form
                                            onSubmit={handleRelativeSubmit(
                                                handleCreateRelative,
                                            )}
                                        >
                                            <div className="grid gap-3 sm:grid-cols-3">
                                                <FormItem
                                                    asterisk
                                                    label="Фамилия"
                                                    invalid={Boolean(
                                                        relativeErrors.lastName,
                                                    )}
                                                    errorMessage={
                                                        relativeErrors.lastName
                                                            ?.message
                                                    }
                                                >
                                                    <Controller
                                                        name="lastName"
                                                        control={
                                                            relativeControl
                                                        }
                                                        render={({
                                                            field,
                                                        }) => (
                                                            <Input
                                                                placeholder="Иванов"
                                                                autoComplete="family-name"
                                                                {...field}
                                                                onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                                onPaste={handleRelativeNamePaste}
                                                                onBlur={(e) => {
                                                                    const normalized = normalizeHumanName(e.target.value)
                                                                    if (normalized !== e.target.value) field.onChange(normalized)
                                                                    field.onBlur()
                                                                }}
                                                            />
                                                        )}
                                                    />
                                                </FormItem>
                                                <FormItem
                                                    asterisk
                                                    label="Имя"
                                                    invalid={Boolean(
                                                        relativeErrors.firstName,
                                                    )}
                                                    errorMessage={
                                                        relativeErrors.firstName
                                                            ?.message
                                                    }
                                                >
                                                    <Controller
                                                        name="firstName"
                                                        control={
                                                            relativeControl
                                                        }
                                                        render={({
                                                            field,
                                                        }) => (
                                                            <Input
                                                                placeholder="Иван"
                                                                autoComplete="given-name"
                                                                {...field}
                                                                onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                                onPaste={handleRelativeNamePaste}
                                                                onBlur={(e) => {
                                                                    const normalized = normalizeHumanName(e.target.value)
                                                                    if (normalized !== e.target.value) field.onChange(normalized)
                                                                    field.onBlur()
                                                                }}
                                                            />
                                                        )}
                                                    />
                                                </FormItem>
                                                <FormItem
                                                    label="Отчество"
                                                    invalid={Boolean(
                                                        relativeErrors.middleName,
                                                    )}
                                                    errorMessage={
                                                        relativeErrors.middleName
                                                            ?.message
                                                    }
                                                >
                                                    <Controller
                                                        name="middleName"
                                                        control={
                                                            relativeControl
                                                        }
                                                        render={({
                                                            field,
                                                        }) => (
                                                            <Input
                                                                placeholder="Иванович"
                                                                autoComplete="additional-name"
                                                                {...field}
                                                                onChange={(e) => field.onChange(e.target.value.replace(/^\s+/, ''))}
                                                                onPaste={handleRelativeNamePaste}
                                                                onBlur={(e) => {
                                                                    const normalized = normalizeHumanName(e.target.value)
                                                                    if (normalized !== e.target.value) field.onChange(normalized)
                                                                    field.onBlur()
                                                                }}
                                                            />
                                                        )}
                                                    />
                                                </FormItem>
                                            </div>
                                            <div className="mt-1 grid gap-3 sm:grid-cols-2">
                                                <FormItem
                                                    asterisk
                                                    label="Телефон"
                                                    invalid={Boolean(
                                                        relativeErrors.phone,
                                                    )}
                                                    errorMessage={
                                                        relativeErrors.phone
                                                            ?.message
                                                    }
                                                >
                                                    <Controller
                                                        name="phone"
                                                        control={
                                                            relativeControl
                                                        }
                                                        render={({
                                                            field,
                                                        }) => (
                                                            <PhoneInput
                                                                value={
                                                                    field.value ??
                                                                    ''
                                                                }
                                                                onBlur={
                                                                    field.onBlur
                                                                }
                                                                onChange={
                                                                    field.onChange
                                                                }
                                                            />
                                                        )}
                                                    />
                                                </FormItem>
                                                <FormItem
                                                    asterisk
                                                    label="Степень родства"
                                                    invalid={Boolean(
                                                        relativeErrors.relation,
                                                    )}
                                                    errorMessage={
                                                        relativeErrors.relation
                                                            ?.message
                                                    }
                                                >
                                                    <Controller
                                                        name="relation"
                                                        control={
                                                            relativeControl
                                                        }
                                                        render={({
                                                            field,
                                                        }) => (
                                                            <Select
                                                                {...selectMenuProps}
                                                                placeholder="Выберите степень родства"
                                                                options={
                                                                    kinshipSelectOptions
                                                                }
                                                                value={
                                                                    kinshipSelectOptions.find(
                                                                        (
                                                                            option,
                                                                        ) =>
                                                                            option.value ===
                                                                            field.value,
                                                                    ) || null
                                                                }
                                                                onChange={(
                                                                    option,
                                                                ) =>
                                                                    field.onChange(
                                                                        (
                                                                            option as SelectOption | null
                                                                        )
                                                                            ?.value ||
                                                                            '',
                                                                    )
                                                                }
                                                            />
                                                        )}
                                                    />
                                                </FormItem>
                                            </div>
                                            <div className="mt-3 flex justify-end gap-2">
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    onClick={() => {
                                                        setIsCreatingRelative(
                                                            false,
                                                        )
                                                        resetRelativeForm(
                                                            emptyRelativeForm,
                                                        )
                                                    }}
                                                >
                                                    Отмена
                                                </Button>
                                                <Button
                                                    variant="solid"
                                                    type="submit"
                                                    size="sm"
                                                    loading={
                                                        isSubmittingRelative
                                                    }
                                                    disabled={
                                                        !isRelativeFormValid ||
                                                        isSubmittingRelative
                                                    }
                                                >
                                                    Добавить родственника
                                                </Button>
                                            </div>
                                        </Form>
                                    </div>
                                )}

                                {selectedRelatives.length > 0 ? (
                                    <div className="space-y-3">
                                        <h6 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                                            Добавленные родственники (
                                            {selectedRelatives.length})
                                        </h6>
                                        <div className="space-y-3">
                                            {selectedRelatives.map(
                                                (relative) => {
                                                    const hasRelation = Boolean(
                                                        relative.relation,
                                                    )
                                                    const kinshipLabel =
                                                        hasRelation
                                                            ? formatFixationKinship(
                                                                  relative.relation,
                                                              )
                                                            : 'Степень родства не указана'

                                                    return (
                                                        <div
                                                            key={
                                                                relative.client
                                                                    .id
                                                            }
                                                            className={classNames(
                                                                'rounded-xl border bg-white p-3.5 transition-colors dark:bg-gray-800',
                                                                hasRelation
                                                                    ? 'border-gray-200 dark:border-gray-700'
                                                                    : 'border-red-500 ring-1 ring-red-500/30 dark:border-red-500/80',
                                                            )}
                                                        >
                                                            <div className="flex items-center justify-between gap-3">
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="flex items-center gap-2">
                                                                        <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                                                                            {
                                                                                relative
                                                                                    .client
                                                                                    .fullName
                                                                            }
                                                                        </p>
                                                                        {relative
                                                                            .client
                                                                            .isNew ? (
                                                                            <span className="shrink-0 rounded-md bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-700 dark:bg-sky-900/30 dark:text-sky-300">
                                                                                Новый
                                                                            </span>
                                                                        ) : null}
                                                                    </div>
                                                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                                                        <span className="text-gray-500 dark:text-gray-400">
                                                                            {relative
                                                                                .client
                                                                                .phone ||
                                                                                '—'}
                                                                        </span>
                                                                        <span className="text-gray-300 dark:text-gray-600">
                                                                            •
                                                                        </span>
                                                                        <span
                                                                            className={
                                                                                hasRelation
                                                                                    ? 'font-medium text-gray-700 dark:text-gray-300'
                                                                                    : 'font-medium text-red-500 dark:text-red-400'
                                                                            }
                                                                        >
                                                                            {
                                                                                kinshipLabel
                                                                            }
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                                <div className="flex items-center gap-1 shrink-0">
                                                                    <Dropdown
                                                                        placement="bottom-end"
                                                                        renderTitle={
                                                                            <Button
                                                                                type="button"
                                                                                size="sm"
                                                                                variant="plain"
                                                                                className="shrink-0 text-gray-500 hover:text-primary dark:text-gray-400 dark:hover:text-primary"
                                                                                icon={
                                                                                    <TbUsers className="text-lg" />
                                                                                }
                                                                                title="Выбрать степень родства"
                                                                            />
                                                                        }
                                                                    >
                                                                        <Dropdown.Item variant="header">
                                                                            <div className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                                                                                Степень
                                                                                родства
                                                                            </div>
                                                                        </Dropdown.Item>
                                                                        {kinshipSelectOptions.map(
                                                                            (
                                                                                option,
                                                                            ) => (
                                                                                <Dropdown.Item
                                                                                    key={
                                                                                        option.value
                                                                                    }
                                                                                    active={
                                                                                        relative.relation ===
                                                                                        option.value
                                                                                    }
                                                                                    onClick={() => {
                                                                                        setSelectedRelatives(
                                                                                            (
                                                                                                prev,
                                                                                            ) =>
                                                                                                prev.map(
                                                                                                    (
                                                                                                        item,
                                                                                                    ) =>
                                                                                                        item
                                                                                                            .client
                                                                                                            .id ===
                                                                                                        relative
                                                                                                            .client
                                                                                                            .id
                                                                                                            ? {
                                                                                                                  ...item,
                                                                                                                  relation:
                                                                                                                      option.value,
                                                                                                              }
                                                                                                            : item,
                                                                                                ),
                                                                                        )
                                                                                    }}
                                                                                >
                                                                                    {
                                                                                        option.label
                                                                                    }
                                                                                </Dropdown.Item>
                                                                            ),
                                                                        )}
                                                                    </Dropdown>
                                                                    <Button
                                                                        type="button"
                                                                        size="sm"
                                                                        variant="plain"
                                                                        className="shrink-0 text-red-500 hover:text-red-600"
                                                                        icon={
                                                                            <TbTrash className="text-lg" />
                                                                        }
                                                                        title="Удалить"
                                                                        onClick={() =>
                                                                            handleRemoveRelative(
                                                                                relative
                                                                                    .client
                                                                                    .id,
                                                                            )
                                                                        }
                                                                    />
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )
                                                },
                                            )}
                                        </div>
                                    </div>
                                ) : !isCreatingRelative ? (
                                    <div className="rounded-xl border border-dashed border-gray-200 py-6 text-center dark:border-gray-700">
                                        <TbUsers className="mx-auto mb-2 text-2xl text-gray-400" />
                                        <p className="text-sm font-medium text-gray-700 dark:text-gray-300">
                                            Родственники не добавлены
                                        </p>
                                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                                            Вы можете найти существующего клиента, создать нового или перейти к следующему шагу
                                        </p>
                                    </div>
                                ) : null}
                            </div>
                        ) : null}

                        {step === 'confirm' ? (
                            <div className="flex flex-col gap-4">
                                <Alert
                                    showIcon
                                    className="[&>div]:items-start border border-amber-300 !bg-amber-100 !text-amber-900 [&_span]:!text-amber-700 dark:border-transparent dark:!bg-warning-subtle dark:!text-warning dark:[&_span]:!text-warning"
                                    type="warning"
                                >
                                    <p>
                                        Обращаем внимание, что продление
                                        фиксации клиента осуществляется Агентом
                                        самостоятельно через Кабинет агента. Для
                                        этого в списке фиксаций необходимо
                                        нажать на активную кнопку «Продлить
                                        фиксацию».
                                    </p>
                                    <p className="mt-2 font-semibold">
                                        После истечения срока фиксации её
                                        продление становится невозможным.
                                    </p>
                                </Alert>
                                <div className="grid gap-4 md:grid-cols-2">
                                <SummaryCard
                                    icon={<TbUser />}
                                    label="Клиент"
                                    title={selectedClient?.fullName || '—'}
                                    subtitle={selectedClient?.phone}
                                    isFilled={Boolean(selectedClient)}
                                    onEdit={() => setStep('client')}
                                />
                                {isAggregatorAgency ? (
                                    <SummaryCard
                                        icon={<TbUser />}
                                        label="Агент"
                                        title={
                                            aggregatorAgentName.trim() || '—'
                                        }
                                        subtitle={
                                            aggregatorAgentPhone || undefined
                                        }
                                        isFilled={
                                            canProceedFromAggregatorFields
                                        }
                                        onEdit={() => setStep('complex')}
                                    />
                                ) : null}
                                <SummaryCard
                                    icon={<TbBuilding />}
                                    label="Дом"
                                    title={selectedComplex?.name || '—'}
                                    subtitle={
                                        WIZARD_EXTENDED_FIELDS_ENABLED
                                            ? propertySubtitle
                                            : selectedComplex?.address
                                    }
                                    isFilled={Boolean(selectedComplex)}
                                    onEdit={() => setStep('complex')}
                                />
                                <SummaryCard
                                    icon={<TbUsers />}
                                    label="Менеджер"
                                    title={
                                        selectedManager &&
                                        selectedManager !== 'any'
                                            ? selectedManager.fullName
                                            : selectedManager === 'any'
                                              ? 'Любой'
                                              : 'Назначить автоматически'
                                    }
                                    subtitle={
                                        selectedManager &&
                                        selectedManager !== 'any'
                                            ? selectedManager.phone
                                            : undefined
                                    }
                                    isFilled={Boolean(
                                        selectedManager &&
                                            selectedManager !== 'any',
                                    )}
                                    onEdit={() => setStep('complex')}
                                />
                                {WIZARD_EXTENDED_FIELDS_ENABLED ? (
                                    <>
                                        <SummaryCard
                                            icon={<TbNote />}
                                            label="Предпочтения"
                                            title={
                                                preferencesSummary ||
                                                'Не указано'
                                            }
                                            isFilled={hasPreferences}
                                            scrollableContent
                                            onEdit={() => setStep('note')}
                                        />
                                        <SummaryCard
                                            icon={<TbUsers />}
                                            label="Родственники"
                                            title={
                                                relativesSummary ||
                                                'Не указаны'
                                            }
                                            subtitle={
                                                selectedRelatives.length > 0
                                                    ? selectedRelatives
                                                          .map(
                                                              (relative) =>
                                                                  relative
                                                                      .client
                                                                      .phone,
                                                          )
                                                          .join(', ')
                                                    : undefined
                                            }
                                            isFilled={
                                                selectedRelatives.length > 0
                                            }
                                            onEdit={() =>
                                                setStep('relatives')
                                            }
                                        />
                                        <SummaryCard
                                            icon={<TbMessage />}
                                            label="Комментарий"
                                            title={
                                                fixationCommentPreview ||
                                                'Не указано'
                                            }
                                            isFilled={hasComment}
                                            scrollableContent
                                            onEdit={() => setStep('note')}
                                        />
                                    </>
                                ) : null}
                                </div>
                            </div>
                        ) : null}
                    </div>

                    {step !== 'client-create' && step !== 'client' ? (
                        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-gray-200 pt-3 dark:border-gray-700 sm:flex-row sm:items-center sm:justify-between">
                            <Button
                                type="button"
                                className="w-full sm:w-auto"
                                icon={<TbArrowLeft />}
                                onClick={() => {
                                    if (step === 'complex') setStep('client')
                                    if (step === 'note') setStep('complex')
                                    if (step === 'relatives') setStep('note')
                                    if (step === 'confirm') {
                                        setStep('relatives')
                                    }
                                }}
                            >
                                Назад
                            </Button>
                            <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                                <Button
                                    type="button"
                                    className="w-full sm:w-auto"
                                    onClick={onClose}
                                >
                                    Отмена
                                </Button>
                                {step === 'complex' ? (
                                    <Button
                                        variant="solid"
                                        className="w-full sm:w-auto"
                                        disabled={!selectedComplex}
                                        onClick={() => {
                                            if (!canProceedFromAggregatorFields) {
                                                setShowAggregatorErrors(true)
                                                return
                                            }
                                            setShowAggregatorErrors(false)
                                            setStep('note')
                                        }}
                                    >
                                        Далее
                                    </Button>
                                ) : null}
                                {step === 'note' ? (
                                    <Button
                                        variant="solid"
                                        className="w-full sm:w-auto"
                                        onClick={() => setStep('relatives')}
                                    >
                                        Далее
                                    </Button>
                                ) : null}
                                {step === 'relatives' ? (
                                    <Button
                                        variant="solid"
                                        className="w-full sm:w-auto"
                                        disabled={!canProceedFromRelatives}
                                        onClick={() => setStep('confirm')}
                                    >
                                        Далее
                                    </Button>
                                ) : null}
                                {step === 'confirm' ? (
                                    <Button
                                        variant="solid"
                                        className="w-full sm:w-auto"
                                        loading={isSubmitting}
                                        onClick={() =>
                                            void handleCreateFixation()
                                        }
                                    >
                                        Создать
                                    </Button>
                                ) : null}
                            </div>
                        </div>
                    ) : null}

                    {step === 'client' ? (
                        <div className="flex shrink-0 justify-end border-t border-gray-200 pt-3 dark:border-gray-700">
                            <Button
                                type="button"
                                className="w-full sm:w-auto"
                                onClick={onClose}
                            >
                                Отмена
                            </Button>
                        </div>
                    ) : null}
                </div>
            </Dialog>

            <Dialog
                isOpen={isCheckboardFullscreen}
                width={
                    typeof window !== 'undefined'
                        ? Math.max(window.innerWidth - 24, 320)
                        : 1200
                }
                height="100%"
                className="!relative !m-0 !h-full !max-h-full !w-full !max-w-full"
                overlayClassName="!z-[60] !box-border !flex !flex-col !p-2 sm:!p-3"
                contentClassName="flex h-full max-h-full min-h-0 flex-col overflow-hidden !mx-0 !my-0 !p-3.5 sm:!p-5"
                style={{
                    content: {
                        position: 'relative',
                        inset: 'unset',
                        top: 'auto',
                        left: 'auto',
                        right: 'auto',
                        bottom: 'auto',
                        margin: 0,
                        transform: 'none',
                        flex: '1 1 auto',
                        minHeight: 0,
                    },
                }}
                onClose={() => setIsCheckboardFullscreen(false)}
                onRequestClose={() => setIsCheckboardFullscreen(false)}
            >
                <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
                    <div className="shrink-0 pr-10">
                        <h5 className="mb-1 text-base font-semibold sm:text-lg">
                            Выбор помещения на шахматке
                        </h5>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                            {selectedComplex?.name || '—'}
                        </p>
                    </div>

                    <PremiseSelectionControls
                        selectedApartment={selectedApartment}
                        onClearSelection={clearPremiseSelection}
                    />

                    {checkboardStatuses.length > 0 ? (
                        <CheckboardLegend statuses={checkboardStatuses} />
                    ) : null}

                    <div className="checkboard-scroll max-h-[calc(100dvh-14rem)] min-h-0 min-w-0 flex-1 overflow-x-auto overflow-y-auto overscroll-y-auto rounded-xl border border-gray-200 p-2 dark:border-gray-700">
                        {isCheckboardLoading ? (
                            <div className="flex h-full min-h-[240px] items-center justify-center text-sm text-gray-500">
                                Загрузка шахматки...
                            </div>
                        ) : selectedComplexCheckboard ? (
                            <CheckboardClassic
                                building={selectedComplexCheckboard}
                                labelMode={checkboardLabelMode}
                                selectedPropertyId={selectedPropertyId}
                                isPropertySelectable={
                                    isCheckboardPropertySelectable
                                }
                                onPropertySelect={
                                    handleCheckboardPropertySelect
                                }
                            />
                        ) : (
                            <div className="flex h-full min-h-[240px] items-center justify-center text-sm text-gray-500">
                                Не удалось загрузить шахматку для выбранного дома
                            </div>
                        )}
                    </div>

                    <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-gray-200 pt-3 dark:border-gray-700">
                        <Button
                            type="button"
                            onClick={() => setIsCheckboardFullscreen(false)}
                        >
                            Закрыть
                        </Button>
                        <Button
                            type="button"
                            variant="solid"
                            onClick={() => setIsCheckboardFullscreen(false)}
                        >
                            Готово
                        </Button>
                    </div>
                </div>
            </Dialog>

            <ConfirmDialog
                isOpen={Boolean(existingClientConflict)}
                type="warning"
                title="Клиент уже существует"
                confirmText="Выбрать этого клиента"
                cancelText="Изменить номер"
                overlayClassName="!z-[70]"
                onClose={handleDismissExistingClient}
                onCancel={handleDismissExistingClient}
                onConfirm={handleConfirmExistingClient}
            >
                <p className="text-sm text-gray-700 dark:text-gray-200">
                    Клиент с номером{' '}
                    <span className="font-medium">
                        {existingClientConflict?.client.phone || '—'}
                    </span>{' '}
                    уже есть в системе.
                </p>
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-200">
                    <span className="font-medium">
                        {existingClientConflict?.client.fullName || '—'}
                    </span>
                </p>
                <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
                    {existingClientConflict?.mode === 'relative'
                        ? 'Можно выбрать его как родственника или изменить номер.'
                        : 'Можно выбрать его для фиксации или изменить номер.'}
                </p>
            </ConfirmDialog>
        </>
    )
}

export default FixationsCreateWizardDialog
