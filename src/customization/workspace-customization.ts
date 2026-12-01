import { Plan, PlanSchema } from '../catalog/schemas/plan.schema';
import {
  ClinicAppointment,
  ClinicAppointmentSchema,
} from '../industry/schemas/clinic-appointment.schema';
import {
  SiteVisit,
  SiteVisitSchema,
} from '../industry/schemas/site-visit.schema';
import { AuditLogsModule } from '../audit-logs/audit-logs.module';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { BusinessType } from '../common/constants/business-types';
import { tenantWrite } from '../common/tenancy/tenant-write';
import {
  TenantSubscription,
  TenantSubscriptionSchema,
} from '../subscriptions/schemas/tenant-subscription.schema';
import { csvCell } from '../common/security/csv-safety';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Module,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  getTenantContext,
  runWithTenant,
} from '../common/tenancy/tenant-context';
import { Tenant, TenantSchema } from '../tenants/schemas/tenant.schema';

export type CustomEntity = 'leads' | 'customers' | 'contacts' | 'deals';
export type CustomFieldType =
  | 'text'
  | 'number'
  | 'date'
  | 'dropdown'
  | 'multi_select'
  | 'checkbox';
export interface CustomField {
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  visible: boolean;
  required: boolean;
  searchable: boolean;
  order: number;
  defaultValue?: unknown;
}
export interface EntityStatus {
  key: string;
  label: string;
  outcome: 'open' | 'won' | 'lost';
}
export interface WorkspaceCustomization {
  revision?: number;
  businessType: BusinessType;
  labels: Record<CustomEntity, string>;
  fields: Record<CustomEntity, CustomField[]>;
  leadStatuses: EntityStatus[];
  dealStages: EntityStatus[];
  hiddenModules: string[];
}

const common = {
  leads: 'Leads',
  customers: 'Customers',
  contacts: 'Contacts',
  deals: 'Deals',
};
export const CUSTOMIZATION_PRESETS: Record<
  WorkspaceCustomization['businessType'],
  Pick<
    WorkspaceCustomization,
    'labels' | 'leadStatuses' | 'dealStages' | 'hiddenModules'
  >
> = {
  general: {
    labels: common,
    leadStatuses: [
      { key: 'NEW', label: 'New', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contacted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Qualified', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Proposal', outcome: 'open' },
      { key: 'WON', label: 'Won', outcome: 'won' },
      { key: 'LOST', label: 'Lost', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'New', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Qualification', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Proposal', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'Negotiation', outcome: 'open' },
      { key: 'WON', label: 'Won', outcome: 'won' },
      { key: 'LOST', label: 'Lost', outcome: 'lost' },
    ],
    hiddenModules: [],
  },
  sales: {
    labels: { ...common, customers: 'Accounts', contacts: 'People' },
    leadStatuses: [
      { key: 'NEW', label: 'New', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contacted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Qualified', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Proposal', outcome: 'open' },
      { key: 'WON', label: 'Won', outcome: 'won' },
      { key: 'LOST', label: 'Lost', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'New', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Qualification', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Proposal', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'Negotiation', outcome: 'open' },
      { key: 'WON', label: 'Won', outcome: 'won' },
      { key: 'LOST', label: 'Lost', outcome: 'lost' },
    ],
    hiddenModules: [],
  },
  real_estate: {
    labels: {
      ...common,
      customers: 'Clients',
      contacts: 'Contacts',
      deals: 'Properties',
    },
    leadStatuses: [
      { key: 'NEW', label: 'New inquiry', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contacted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Qualified', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Viewing scheduled', outcome: 'open' },
      { key: 'WON', label: 'Closed', outcome: 'won' },
      { key: 'LOST', label: 'Not proceeding', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'New listing', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Qualified buyer', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Viewing', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'Offer / negotiation', outcome: 'open' },
      { key: 'WON', label: 'Sold', outcome: 'won' },
      { key: 'LOST', label: 'Withdrawn', outcome: 'lost' },
    ],
    hiddenModules: [],
  },
  clinic: {
    labels: {
      ...common,
      customers: 'Patients',
      contacts: 'Care team',
      deals: 'Services',
    },
    leadStatuses: [
      { key: 'NEW', label: 'New inquiry', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contacted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Consultation booked', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Follow-up', outcome: 'open' },
      { key: 'WON', label: 'Converted', outcome: 'won' },
      { key: 'LOST', label: 'Closed', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'Requested', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Assessment', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Planned', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'In progress', outcome: 'open' },
      { key: 'WON', label: 'Completed', outcome: 'won' },
      { key: 'LOST', label: 'Cancelled', outcome: 'lost' },
    ],
    hiddenModules: [],
  },
  hospital: {
    labels: {
      ...common,
      customers: 'Patients',
      contacts: 'Administrative contacts',
      deals: 'Services',
    },
    leadStatuses: [
      { key: 'NEW', label: 'New inquiry', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contacted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Consultation booked', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Follow-up', outcome: 'open' },
      { key: 'WON', label: 'Converted', outcome: 'won' },
      { key: 'LOST', label: 'Closed', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'Requested', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Review', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Planned', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'In progress', outcome: 'open' },
      { key: 'WON', label: 'Completed', outcome: 'won' },
      { key: 'LOST', label: 'Cancelled', outcome: 'lost' },
    ],
    hiddenModules: [],
  },
  call_center: {
    labels: {
      ...common,
      leads: 'Enquiries',
      customers: 'Clients',
      deals: 'Opportunities',
    },
    leadStatuses: [
      { key: 'NEW', label: 'New enquiry', outcome: 'open' },
      { key: 'CONTACTED', label: 'Contact attempted', outcome: 'open' },
      { key: 'QUALIFIED', label: 'Qualified', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Callback scheduled', outcome: 'open' },
      { key: 'WON', label: 'Converted', outcome: 'won' },
      { key: 'LOST', label: 'Not proceeding', outcome: 'lost' },
    ],
    dealStages: [
      { key: 'NEW', label: 'New opportunity', outcome: 'open' },
      { key: 'QUALIFICATION', label: 'Qualification', outcome: 'open' },
      { key: 'PROPOSAL', label: 'Offer shared', outcome: 'open' },
      { key: 'NEGOTIATION', label: 'Follow-up', outcome: 'open' },
      { key: 'WON', label: 'Converted', outcome: 'won' },
      { key: 'LOST', label: 'Closed without sale', outcome: 'lost' },
    ],
    hiddenModules: ['INDUSTRY'],
  },
};

const emptyFields = (): Record<CustomEntity, CustomField[]> => ({
  leads: [],
  customers: [],
  contacts: [],
  deals: [],
});
const initialIndustryFields = (
  businessType: BusinessType,
): Record<CustomEntity, CustomField[]> => {
  const fields = emptyFields();
  const textField = (
    key: string,
    label: string,
    order: number,
  ): CustomField => ({
    key,
    label,
    type: 'text',
    visible: true,
    required: false,
    searchable: true,
    order,
  });
  if (businessType === 'hospital') {
    fields.leads = [
      textField('requested_department', 'Requested department', 0),
    ];
    fields.customers = [
      textField('administrative_reference', 'Administrative reference', 0),
    ];
  }
  if (businessType === 'call_center') {
    fields.leads = [
      textField('campaign_name', 'Campaign name', 0),
      textField('contact_time_preference', 'Preferred contact time', 1),
    ];
  }
  return fields;
};
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const DEFAULT_CUSTOMIZATION = (): WorkspaceCustomization => ({
  businessType: 'general',
  ...clone(CUSTOMIZATION_PRESETS.general),
  fields: emptyFields(),
});
export const defaultWorkspaceCustomization = (
  businessType: WorkspaceCustomization['businessType'] = 'general',
): WorkspaceCustomization => ({
  businessType,
  ...clone(
    CUSTOMIZATION_PRESETS[businessType] || CUSTOMIZATION_PRESETS.general,
  ),
  fields: initialIndustryFields(businessType),
});
const CORE_KEYS = new Set([
  '_id',
  'id',
  'tenantId',
  'createdAt',
  'updatedAt',
  'createdBy',
  'ownerId',
  'assignedTo',
  'status',
  'stage',
  'customFields',
]);

@Injectable()
export class WorkspaceCustomizationService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<Tenant>,
    private readonly auditLogs: AuditLogsService,
    @InjectModel(TenantSubscription.name)
    private readonly subscriptions: Model<TenantSubscription>,
    @InjectModel(Plan.name) private readonly plans: Model<Plan>,
    @InjectModel(ClinicAppointment.name)
    private readonly appointments: Model<ClinicAppointment>,
    @InjectModel(SiteVisit.name) private readonly visits: Model<SiteVisit>,
  ) {}

  async get(): Promise<WorkspaceCustomization> {
    const id = getTenantContext()?.tenantId;
    if (!id) throw new BadRequestException('Company context is required');
    const tenant = await this.tenants
      .findById(id)
      .select('settings.customization')
      .lean();
    const stored = tenant?.settings?.customization as
      | Partial<WorkspaceCustomization>
      | undefined;
    const businessType = stored?.businessType || 'general';
    const preset =
      CUSTOMIZATION_PRESETS[businessType] || CUSTOMIZATION_PRESETS.general;
    return {
      ...DEFAULT_CUSTOMIZATION(),
      ...clone(preset),
      ...stored,
      businessType,
      revision: stored?.revision ?? 0,
      labels: { ...preset.labels, ...stored?.labels },
      fields: { ...emptyFields(), ...stored?.fields },
    };
  }

  async update(input: Partial<WorkspaceCustomization>, userId: string) {
    const id = getTenantContext()?.tenantId;
    if (!id) throw new BadRequestException('Company context is required');
    this.validateUpdateShape(input);
    return tenantWrite(this.tenants, id, () =>
      this.updateLocked(id, input, userId),
    );
  }

  private async updateLocked(
    id: string,
    input: Partial<WorkspaceCustomization>,
    userId: string,
  ) {
    const current = await this.get();
    if (input.revision !== current.revision) {
      throw new ConflictException(
        'Customization has changed. Reload the page and apply your changes again.',
      );
    }
    const businessType = input.businessType ?? current.businessType;
    if (
      !Object.prototype.hasOwnProperty.call(CUSTOMIZATION_PRESETS, businessType)
    )
      throw new BadRequestException('Unsupported business type');
    if (businessType !== current.businessType) {
      const subscriptions = await this.subscriptions
        .find({ tenantId: id, productCode: 'CRM', isCurrent: true })
        .lean();
      for (const subscription of subscriptions) {
        if (
          !['active', 'trial', 'grace_period'].includes(subscription.status) ||
          subscription.planChangePending
        )
          throw new ConflictException(
            'Finish pending billing operations and restore an active subscription before changing industry',
          );
        for (const terms of [
          subscription.currentPlan,
          subscription.scheduledPlan,
        ].filter(Boolean)) {
          const plan = terms!.eligibleBusinessTypes
            ? null
            : await this.plans
                .findOne({ _id: terms!.planId, version: terms!.planVersion })
                .lean();
          const eligible =
            terms!.eligibleBusinessTypes || plan?.eligibleBusinessTypes || [];
          if (
            !eligible.includes(current.businessType) ||
            !eligible.includes(businessType)
          )
            throw new ConflictException(
              'The current and scheduled plans must support both industries before switching',
            );
        }
      }
      const leavesClinic =
        ['clinic', 'hospital'].includes(current.businessType) &&
        !['clinic', 'hospital'].includes(businessType);
      if (
        leavesClinic &&
        (await runWithTenant({ ...getTenantContext()!, allOffices: true }, () =>
          this.appointments.exists({ status: 'BOOKED' }),
        ))
      )
        throw new ConflictException(
          'Complete or cancel booked appointments before leaving clinic administration',
        );
      if (
        current.businessType === 'real_estate' &&
        businessType !== 'real_estate' &&
        (await runWithTenant({ ...getTenantContext()!, allOffices: true }, () =>
          this.visits.exists({ status: 'SCHEDULED' }),
        ))
      )
        throw new ConflictException(
          'Complete or cancel scheduled site visits before leaving real estate',
        );
    }
    const next: WorkspaceCustomization = {
      ...current,
      ...input,
      businessType,
      revision: (current.revision ?? 0) + 1,
      labels: { ...current.labels, ...input.labels },
      fields: { ...current.fields, ...input.fields },
      leadStatuses: input.leadStatuses ?? current.leadStatuses,
      dealStages: input.dealStages ?? current.dealStages,
      hiddenModules: input.hiddenModules || current.hiddenModules,
    };
    for (const entity of [
      'leads',
      'customers',
      'contacts',
      'deals',
    ] as CustomEntity[]) {
      const label = next.labels[entity];
      if (typeof label !== 'string' || !label.trim() || label.length > 40)
        throw new BadRequestException(`Invalid ${entity} display name`);
      const requestedFields = next.fields[entity] || [];
      const previousFields = current.fields[entity] || [];
      next.fields[entity] = [
        ...requestedFields.map((field) => {
          const previous = previousFields.find(
            (item) => item.key === field.key,
          );
          if (!previous) return field;
          if (previous.type !== field.type)
            throw new BadRequestException(
              `The type of ${previous.label} cannot be changed after records use its key`,
            );
          const options = field.options || [];
          return {
            ...field,
            options: previous.options
              ? [...new Set([...previous.options, ...options])]
              : options,
          };
        }),
        ...previousFields
          .filter(
            (previous) =>
              !requestedFields.some((field) => field.key === previous.key),
          )
          .map((field) => ({ ...field, visible: false })),
      ];
      if (
        next.fields[entity].some(
          (field) =>
            field.required &&
            !field.visible &&
            field.defaultValue === undefined,
        )
      )
        throw new BadRequestException(
          `A hidden required field for ${entity} must have a default value`,
        );
      this.validateDefinitions(entity, next.fields[entity]);
    }
    next.leadStatuses = [
      ...next.leadStatuses,
      ...current.leadStatuses.filter(
        (item) =>
          !next.leadStatuses.some((nextItem) => nextItem.key === item.key),
      ),
    ];
    next.dealStages = [
      ...next.dealStages,
      ...current.dealStages.filter(
        (item) =>
          !next.dealStages.some((nextItem) => nextItem.key === item.key),
      ),
    ];
    for (const key of ['leadStatuses', 'dealStages'] as const) {
      for (const previous of current[key]) {
        if (
          next[key].find((item) => item.key === previous.key)?.outcome !==
          previous.outcome
        ) {
          throw new BadRequestException(
            `The reporting outcome of ${previous.key} cannot change. Add a new stage instead.`,
          );
        }
      }
    }
    this.validateStatuses(next.leadStatuses, 'lead status');
    this.validateStatuses(next.dealStages, 'deal stage');
    const allowedModules = new Set([
      'USERS',
      'ROLES',
      'OFFICES',
      'LEADS',
      'CUSTOMERS',
      'CONTACTS',
      'DEALS',
      'TASKS',
      'FOLLOWUPS',
      'NOTES',
      'FILES',
      'QUOTATIONS',
      'INVOICES',
      'ACTIVITIES',
      'NOTIFICATIONS',
      'REPORTS',
      'COMMENTS',
      'INTEGRATIONS',
      'SAVED_FILTERS',
      'TAGS',
      'AUDIT_LOGS',
      'EMAILS',
      'INDUSTRY',
    ]);
    if (
      !Array.isArray(next.hiddenModules) ||
      next.hiddenModules.some(
        (m) => typeof m !== 'string' || !allowedModules.has(m),
      )
    )
      throw new BadRequestException(
        'Invalid or essential module cannot be hidden',
      );
    await this.tenants.updateOne(
      { _id: id },
      { $set: { 'settings.customization': next } },
    );
    await this.auditLogs.configurationChange(
      userId,
      'WorkspaceCustomization',
      current,
      next,
    );
    return next;
  }

  private validateUpdateShape(input: Partial<WorkspaceCustomization>) {
    const object = (value: unknown): value is Record<string, unknown> =>
      !!value && typeof value === 'object' && !Array.isArray(value);
    if (!object(input))
      throw new BadRequestException('Customization must be an object');
    const keys = [
      'revision',
      'businessType',
      'labels',
      'fields',
      'leadStatuses',
      'dealStages',
      'hiddenModules',
    ];
    if (Object.keys(input).some((key) => !keys.includes(key)))
      throw new BadRequestException('Unknown customization setting');
    if (!Number.isSafeInteger(input.revision) || (input.revision ?? -1) < 0)
      throw new BadRequestException(
        'Load the current customization revision before saving',
      );
    if (
      input.businessType !== undefined &&
      (typeof input.businessType !== 'string' ||
        !Object.prototype.hasOwnProperty.call(
          CUSTOMIZATION_PRESETS,
          input.businessType,
        ))
    )
      throw new BadRequestException('Unsupported business type');
    const entities = ['leads', 'customers', 'contacts', 'deals'];
    for (const key of ['labels', 'fields'] as const) {
      if (
        input[key] !== undefined &&
        (!object(input[key]) ||
          Object.keys(input[key]).some((entity) => !entities.includes(entity)))
      )
        throw new BadRequestException(`Invalid ${key}`);
    }
    for (const fields of Object.values(input.fields ?? {})) {
      if (
        !Array.isArray(fields) ||
        fields.some(
          (field) =>
            !object(field) ||
            typeof field.key !== 'string' ||
            typeof field.label !== 'string' ||
            (field.options !== undefined &&
              (!Array.isArray(field.options) ||
                field.options.some(
                  (option: unknown) => typeof option !== 'string',
                ))),
        )
      )
        throw new BadRequestException('Invalid custom field definitions');
    }
    for (const key of ['leadStatuses', 'dealStages'] as const) {
      const items = input[key];
      if (
        items !== undefined &&
        (!Array.isArray(items) ||
          items.some(
            (item) =>
              !object(item) ||
              typeof item.key !== 'string' ||
              typeof item.label !== 'string',
          ))
      )
        throw new BadRequestException(`Invalid ${key}`);
    }
    if (
      input.hiddenModules !== undefined &&
      !Array.isArray(input.hiddenModules)
    )
      throw new BadRequestException('Invalid hidden modules');
  }

  async validateValues(
    entity: CustomEntity,
    value: unknown,
    existing: Record<string, unknown> = {},
    creating = false,
  ): Promise<Record<string, unknown>> {
    const config = await this.get();
    const supplied = value === undefined ? {} : value;
    if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied))
      throw new BadRequestException('Custom fields must be an object');
    const incoming = supplied as Record<string, unknown>;
    const merged = {
      ...existing,
      ...(creating
        ? Object.fromEntries(
            (config.fields[entity] || [])
              .filter((field) => field.defaultValue !== undefined)
              .map((field) => [field.key, field.defaultValue]),
          )
        : {}),
      ...incoming,
    };
    const definitions = config.fields[entity] || [];
    const known = new Set(definitions.map((field) => field.key));
    for (const key of Object.keys(supplied)) {
      if (!known.has(key) && !(key in existing))
        throw new BadRequestException(`Unknown custom field: ${key}`);
    }
    for (const field of definitions) {
      const v = merged[field.key];
      if (
        field.required &&
        (v === undefined || v === null || v === '') &&
        (creating || field.key in incoming)
      )
        throw new BadRequestException(`${field.label} is required`);
      if (v === undefined || v === null || v === '') continue;
      const valid =
        field.type === 'text'
          ? typeof v === 'string' && v.length <= 2000
          : field.type === 'number'
            ? typeof v === 'number' && Number.isFinite(v)
            : field.type === 'date'
              ? typeof v === 'string' && !Number.isNaN(Date.parse(v))
              : field.type === 'checkbox'
                ? typeof v === 'boolean'
                : field.type === 'dropdown'
                  ? typeof v === 'string' && field.options?.includes(v)
                  : field.type === 'multi_select'
                    ? Array.isArray(v) &&
                      v.length <= 50 &&
                      v.every(
                        (item) =>
                          typeof item === 'string' &&
                          field.options?.includes(item),
                      )
                    : false;
      if (!valid)
        throw new BadRequestException(`${field.label} has an invalid value`);
    }
    if (Object.keys(merged).length > 50)
      throw new BadRequestException(
        'A record can contain at most 50 custom fields',
      );
    return merged;
  }

  searchClauses(
    config: WorkspaceCustomization,
    entity: CustomEntity,
    search: string,
  ) {
    const safe = search.trim().slice(0, 100);
    return (config.fields[entity] || [])
      .filter(
        (field) =>
          field.visible &&
          field.searchable &&
          ['text', 'dropdown'].includes(field.type),
      )
      .map((field) => ({
        [`customFields.${field.key}`]: {
          $regex: safe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          $options: 'i',
        },
      }));
  }

  customFieldFilters(
    config: WorkspaceCustomization,
    entity: CustomEntity,
    query: Record<string, unknown>,
  ) {
    const filter: Record<string, unknown> = {};
    for (const field of config.fields[entity] || []) {
      const key = `customField_${field.key}`;
      const value = query[key];
      if (value === undefined || value === '') continue;
      if (!field.visible || !field.searchable)
        throw new BadRequestException(
          `Filtering is disabled for ${field.label}`,
        );
      const valid =
        field.type === 'number'
          ? Number.isFinite(Number(value))
          : field.type === 'checkbox'
            ? ['true', 'false', true, false].includes(value as string | boolean)
            : field.type === 'date'
              ? typeof value === 'string' && !Number.isNaN(Date.parse(value))
              : ['text', 'dropdown', 'multi_select'].includes(field.type) &&
                typeof value === 'string' &&
                (!['dropdown', 'multi_select'].includes(field.type) ||
                  field.options?.includes(value));
      if (!valid)
        throw new BadRequestException(
          `Invalid filter value for ${field.label}`,
        );
      filter[`customFields.${field.key}`] =
        field.type === 'number'
          ? Number(value)
          : field.type === 'checkbox'
            ? value === true || value === 'true'
            : value;
    }
    return filter;
  }

  async toCsv(entity: CustomEntity, records: any[]) {
    const standard: Record<CustomEntity, string[]> = {
      leads: [
        'name',
        'email',
        'phone',
        'company',
        'status',
        'source',
        'notes',
        'createdAt',
      ],
      customers: [
        'name',
        'email',
        'phone',
        'company',
        'industry',
        'address',
        'city',
        'state',
        'country',
        'website',
        'designation',
        'isActive',
        'createdAt',
      ],
      contacts: [
        'firstName',
        'lastName',
        'email',
        'phone',
        'designation',
        'customerId',
        'isPrimary',
        'createdAt',
      ],
      deals: [
        'title',
        'customerId',
        'stage',
        'value',
        'currency',
        'probability',
        'expectedCloseDate',
        'description',
        'createdAt',
      ],
    };
    const fields = (await this.get()).fields[entity] || [];
    const columns = [
      '_id',
      ...standard[entity],
      ...fields.map((field) => `customFields.${field.key}`),
    ];
    const labels: Record<string, string> = { _id: 'ID' };
    for (const key of standard[entity])
      labels[key] = key
        .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)
        .replace(/^./, (letter) => letter.toUpperCase());
    for (const field of fields)
      labels[`customFields.${field.key}`] = field.label;
    const rows = records.map((record) => {
      const item =
        typeof record?.toObject === 'function' ? record.toObject() : record;
      return columns.map((column) =>
        column.startsWith('customFields.')
          ? csvCell(item.customFields?.[column.slice('customFields.'.length)])
          : csvCell(item[column]),
      );
    });
    return [
      columns.map((column) => csvCell(labels[column] || column)).join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\r\n');
  }

  private validateDefinitions(entity: CustomEntity, fields: CustomField[]) {
    if (!Array.isArray(fields) || fields.length > 50)
      throw new BadRequestException(
        `Maximum 50 custom fields are allowed for ${entity}`,
      );
    const keys = new Set<string>();
    for (const f of fields) {
      if (
        !f ||
        !/^[a-z][a-z0-9_]{0,39}$/.test(f.key) ||
        CORE_KEYS.has(f.key) ||
        keys.has(f.key)
      )
        throw new BadRequestException(
          `Invalid or duplicate custom field key for ${entity}`,
        );
      keys.add(f.key);
      if (
        typeof f.label !== 'string' ||
        !f.label.trim() ||
        f.label.length > 80 ||
        ![
          'text',
          'number',
          'date',
          'dropdown',
          'multi_select',
          'checkbox',
        ].includes(f.type) ||
        typeof f.visible !== 'boolean' ||
        typeof f.required !== 'boolean' ||
        typeof f.searchable !== 'boolean' ||
        !Number.isInteger(f.order)
      )
        throw new BadRequestException(
          `Invalid custom field definition for ${entity}`,
        );
      if (
        ['dropdown', 'multi_select'].includes(f.type) &&
        (!Array.isArray(f.options) ||
          f.options.length < 1 ||
          f.options.length > 30 ||
          f.options.some(
            (o) => typeof o !== 'string' || !o.trim() || o.length > 80,
          ))
      )
        throw new BadRequestException(
          `${f.label} needs between 1 and 30 valid options`,
        );
      if (
        Array.isArray(f.options) &&
        new Set(f.options).size !== f.options.length
      )
        throw new BadRequestException(`${f.label} options must be unique`);
      if (f.defaultValue !== undefined) {
        const value = f.defaultValue;
        const validDefault =
          f.type === 'text'
            ? typeof value === 'string' && value.length <= 2000
            : f.type === 'number'
              ? typeof value === 'number' && Number.isFinite(value)
              : f.type === 'date'
                ? typeof value === 'string' && !Number.isNaN(Date.parse(value))
                : f.type === 'checkbox'
                  ? typeof value === 'boolean'
                  : f.type === 'dropdown'
                    ? typeof value === 'string' && f.options?.includes(value)
                    : f.type === 'multi_select'
                      ? Array.isArray(value) &&
                        value.length <= 50 &&
                        value.every(
                          (item) =>
                            typeof item === 'string' &&
                            f.options?.includes(item),
                        )
                      : false;
        if (!validDefault)
          throw new BadRequestException(
            `${f.label} has an invalid default value`,
          );
      }
    }
  }

  private validateStatuses(statuses: EntityStatus[], label: string) {
    if (!Array.isArray(statuses) || statuses.length < 3 || statuses.length > 20)
      throw new BadRequestException(
        `${label} list must contain 3 to 20 stages`,
      );
    const keys = new Set<string>();
    for (const status of statuses) {
      if (
        !/^[A-Z][A-Z0-9_]{0,39}$/.test(status.key) ||
        keys.has(status.key) ||
        !status.label.trim() ||
        status.label.length > 80 ||
        !['open', 'won', 'lost'].includes(status.outcome)
      )
        throw new BadRequestException(`Invalid ${label} configuration`);
      keys.add(status.key);
    }
    for (const outcome of ['open', 'won', 'lost'])
      if (!statuses.some((s) => s.outcome === outcome))
        throw new BadRequestException(
          `${label} needs at least one ${outcome} stage`,
        );
  }
}

@Module({
  imports: [
    AuditLogsModule,
    MongooseModule.forFeature([
      { name: Tenant.name, schema: TenantSchema },
      { name: Plan.name, schema: PlanSchema },
      { name: ClinicAppointment.name, schema: ClinicAppointmentSchema },
      { name: SiteVisit.name, schema: SiteVisitSchema },
      { name: TenantSubscription.name, schema: TenantSubscriptionSchema },
    ]),
  ],
  providers: [WorkspaceCustomizationService],
  exports: [WorkspaceCustomizationService],
})
export class WorkspaceCustomizationModule {}
