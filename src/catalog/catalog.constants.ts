export {
  BUSINESS_TYPES as PLAN_BUSINESS_TYPES,
  BusinessType as PlanBusinessType,
} from '../common/constants/business-types';

export const ENTITLEMENT_DEFINITIONS = [
  { key: 'crm.core', type: 'feature', description: 'CRM workspace access' },
  { key: 'crm.reports', type: 'feature', description: 'Advanced reporting' },
  { key: 'crm.integrations', type: 'feature', description: 'CRM integrations' },
  { key: 'crm.dashboard', type: 'feature', description: 'Dashboard' },
  { key: 'crm.users', type: 'feature', description: 'Users' },
  { key: 'crm.roles', type: 'feature', description: 'Roles' },
  { key: 'crm.offices', type: 'feature', description: 'Offices' },
  { key: 'crm.leads', type: 'feature', description: 'Leads' },
  { key: 'crm.customers', type: 'feature', description: 'Customers' },
  { key: 'crm.contacts', type: 'feature', description: 'Contacts' },
  { key: 'crm.deals', type: 'feature', description: 'Deals' },
  { key: 'crm.tasks', type: 'feature', description: 'Tasks' },
  { key: 'crm.followups', type: 'feature', description: 'Followups' },
  { key: 'crm.notes', type: 'feature', description: 'Notes' },
  { key: 'crm.files', type: 'feature', description: 'Files' },
  { key: 'crm.quotations', type: 'feature', description: 'Quotations' },
  { key: 'crm.invoices', type: 'feature', description: 'Invoices' },
  { key: 'crm.activities', type: 'feature', description: 'Activities' },
  { key: 'crm.notifications', type: 'feature', description: 'Notifications' },
  { key: 'crm.comments', type: 'feature', description: 'Comments' },
  { key: 'crm.saved_filters', type: 'feature', description: 'Saved filters' },
  { key: 'crm.tags', type: 'feature', description: 'Tags' },
  { key: 'crm.audit_logs', type: 'feature', description: 'Audit logs' },
  { key: 'crm.emails', type: 'feature', description: 'Emails' },
  {
    key: 'crm.industry',
    type: 'feature',
    description: 'Appointment scheduling and real estate workflows',
  },
  { key: 'hrms.core', type: 'feature', description: 'HRMS workspace access' },
  {
    key: 'nivaaspay.core',
    type: 'feature',
    description: 'NivaasPay workspace access',
  },
  {
    key: 'seats',
    type: 'limit',
    description: 'Maximum active members',
    unit: 'members',
  },
  {
    key: 'offices',
    type: 'limit',
    description: 'Maximum active offices',
    unit: 'offices',
  },
  {
    key: 'storage_bytes',
    type: 'limit',
    description: 'Storage allowance',
    unit: 'bytes',
  },
  {
    key: 'leads_per_month',
    type: 'usage',
    description: 'Monthly lead creation allowance',
    unit: 'leads/month',
  },
  {
    key: 'api_calls_per_month',
    type: 'usage',
    description: 'Monthly API request allowance',
    unit: 'requests/month',
  },
] as const;

export type EntitlementDefinition = (typeof ENTITLEMENT_DEFINITIONS)[number];
