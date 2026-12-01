import { Customer } from '../customers/schemas/customer.schema';
import { Contact } from '../contacts/schemas/contact.schema';
import { AbuseProtectionService } from '../common/security/abuse-protection.service';
import { afterTenantCommit } from '../common/tenancy/tenant-write';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  HttpException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Model, Types } from 'mongoose';
import { Queue } from 'bullmq';
import * as nodemailer from 'nodemailer';
import {
  EmailTemplate,
  EmailTemplateDocument,
} from './schemas/email-template.schema';
import {
  EmailLog,
  EmailLogDocument,
  EmailStatus,
} from './schemas/email-log.schema';
import { SettingsService } from '../settings/settings.service';
import { parseTemplate } from './utils/template-parser';
import {
  getTenantContext,
  runWithTenant,
} from '../common/tenancy/tenant-context';

@Injectable()
export class EmailsService {
  constructor(
    private readonly abuse: AbuseProtectionService,
    @InjectModel(EmailTemplate.name)
    private emailTemplateModel: Model<EmailTemplateDocument>,

    @InjectModel(EmailLog.name)
    private emailLogModel: Model<EmailLogDocument>,

    @InjectQueue('emails')
    private emailQueue: Queue,

    private settingsService: SettingsService,
    @InjectModel(Customer.name) private customers: Model<Customer>,
    @InjectModel(Contact.name) private contacts: Model<Contact>,
  ) {}

  // ========== TEMPLATES ==========

  async createTemplate(data: any) {
    const existing = await this.emailTemplateModel.findOne({
      code: data.code?.toUpperCase(),
    });

    if (existing) {
      throw new BadRequestException(
        `Template with code "${data.code}" already exists`,
      );
    }

    const template = await this.emailTemplateModel.create({
      code: data.code.toUpperCase().trim(),
      name: data.name.trim(),
      type: data.type || 'TRANSACTIONAL',
      subject: data.subject.trim(),
      body: data.body.trim(),
      isActive: data.isActive !== false,
    });

    return {
      success: true,
      message: 'Email template created',
      data: template,
    };
  }

  async getTemplates(query: any = {}) {
    const { page = 1, limit = 20, type, search, isActive } = query;

    const filter: any = {};
    if (type) filter.type = type;
    if (isActive !== undefined)
      filter.isActive = isActive === 'true' || isActive === true;
    if (search) {
      filter.$or = [
        { name: { $regex: literalSearch(search), $options: 'i' } },
        { code: { $regex: literalSearch(search), $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.emailTemplateModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.emailTemplateModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getTemplateByCode(code: string) {
    const template = await this.emailTemplateModel.findOne({
      code: code.toUpperCase(),
      isActive: true,
    });

    if (!template) {
      throw new NotFoundException('Email template not found');
    }

    return {
      success: true,
      data: template,
    };
  }

  async updateTemplate(id: string, data: any) {
    const updateData: any = { updatedAt: new Date() };
    if (data.name) updateData.name = data.name.trim();
    if (data.subject) updateData.subject = data.subject.trim();
    if (data.body) updateData.body = data.body.trim();
    if (data.type) updateData.type = data.type;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;

    const template = await this.emailTemplateModel.findByIdAndUpdate(
      id,
      updateData,
      { returnDocument: 'after' },
    );

    if (!template) {
      throw new NotFoundException('Email template not found');
    }

    return {
      success: true,
      message: 'Email template updated',
      data: template,
    };
  }

  async deleteTemplate(id: string) {
    const template = await this.emailTemplateModel.findByIdAndDelete(id);

    if (!template) {
      throw new NotFoundException('Email template not found');
    }

    return {
      success: true,
      message: 'Email template deleted',
    };
  }

  // ========== EMAIL LOGS ==========

  async getLogs(query: any = {}) {
    const { page = 1, limit = 20, status, templateCode, search } = query;

    const filter: any = {};
    if (status) filter.status = status;
    if (templateCode) filter.templateCode = templateCode.toUpperCase();
    if (search) {
      filter.$or = [
        { to: { $regex: literalSearch(search), $options: 'i' } },
        { subject: { $regex: literalSearch(search), $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.emailLogModel
        .find(filter)
        .populate('createdBy', 'firstName lastName email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.emailLogModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // ========== SEND EMAIL ==========

  async queueTemplateEmail(
    templateCode: string,
    to: string,
    variables: Record<string, any>,
    createdBy?: string,
  ) {
    // Validate email
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(to)) {
      throw new BadRequestException('Invalid email address');
    }

    const template = await this.emailTemplateModel.findOne({
      code: templateCode.toUpperCase(),
      isActive: true,
    });

    if (!template) {
      throw new NotFoundException(
        `Email template "${templateCode}" not found or inactive`,
      );
    }

    const tenantId = getTenantContext()?.tenantId;
    if (!tenantId)
      throw new BadRequestException('Email requires company context');
    const denied = await this.recipientRestriction(
      to,
      template.type === 'PROMOTIONAL',
    );
    if (denied)
      throw new BadRequestException({
        code: 'COMMUNICATION_NOT_ALLOWED',
        message: denied,
      });
    await this.abuse.crmEmail(to, tenantId, createdBy);
    const log = await this.emailLogModel.create({
      to: to.toLowerCase().trim(),
      templateCode: templateCode.toUpperCase(),
      purpose: template.type,
      status: EmailStatus.PENDING,
      payload: variables,
      createdBy: createdBy ? new Types.ObjectId(createdBy) : undefined,
    });

    await afterTenantCommit(() =>
      this.emailQueue.add(
        'send-email',
        { emailLogId: log._id.toString(), tenantId },
        {
          jobId: `email-${log._id}`,
          attempts: 5,
          backoff: { type: 'exponential', delay: 2000 },
        },
      ),
    );

    return {
      success: true,
      message: 'Email queued for sending',
      data: log,
    };
  }

  private async recipientRestriction(
    email: string,
    promotional: boolean,
  ): Promise<string | null> {
    const scope = getTenantContext();
    if (!scope?.tenantId)
      throw new BadRequestException('Company context is required');
    return runWithTenant({ ...scope, allOffices: true }, async () => {
      const normalized = email.trim().toLowerCase();
      // Company-wide opt-outs apply even when a duplicate recipient lives in another office.
      const customers = await this.customers
        .find({ email: normalized })
        .select('communicationPreferences')
        .lean();
      const contacts = await this.contacts
        .find({ email: normalized })
        .select('communicationPreferences')
        .lean();
      const records = [...customers, ...contacts];
      if (
        records.some(
          (record) => record.communicationPreferences?.email === 'blocked',
        )
      )
        return 'Email is blocked by recipient communication preferences';
      if (
        promotional &&
        (!records.length ||
          records.some(
            (record) =>
              record.communicationPreferences?.marketingConsent !== 'granted' ||
              record.communicationPreferences?.email !== 'allowed',
          ))
      )
        return 'Promotional email requires recorded marketing consent and email permission';
      return null;
    });
  }

  async sendEmail(emailLogId: string, tenantId?: string) {
    if (!tenantId)
      throw new BadRequestException('Email job is missing tenant context');
    return runWithTenant({ tenantId }, () =>
      this.sendEmailInTenant(emailLogId),
    );
  }

  private async sendEmailInTenant(emailLogId: string) {
    const log = await this.emailLogModel.findById(emailLogId);

    if ([EmailStatus.SENT, EmailStatus.SUPPRESSED].includes(log?.status))
      return;
    if (!log) {
      throw new NotFoundException('Email log not found');
    }

    const template = await this.emailTemplateModel.findOne({
      code: log.templateCode,
    });

    if (!template || !template.isActive) {
      log.status = EmailStatus.FAILED;
      log.error = 'Template is missing or inactive';
      await log.save();
      return;
    }

    const denied = await this.recipientRestriction(
      log.to,
      log.purpose === 'PROMOTIONAL' || template.type === 'PROMOTIONAL',
    );
    if (denied) {
      log.status = EmailStatus.SUPPRESSED;
      log.error = denied;
      await log.save();
      return;
    }

    // Get SMTP settings
    const settings = await this.settingsService.getSettings();
    // Never send platform credentials to a tenant-selected SMTP server.
    const smtp = settings.data?.smtp?.host
      ? settings.data.smtp
      : {
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: process.env.SMTP_SECURE === 'true',
          username: process.env.SMTP_USER,
          password: process.env.SMTP_PASSWORD,
          fromEmail: process.env.SMTP_FROM || process.env.SMTP_USER,
          fromName: process.env.PLATFORM_NAME || 'CRM',
        };
    const allowedHosts = [
      process.env.SMTP_HOST,
      ...(process.env.SMTP_ALLOWED_HOSTS || '').split(','),
    ]
      .filter(Boolean)
      .map((host) => host.trim().toLowerCase());
    if (
      process.env.NODE_ENV === 'production' &&
      smtp.host &&
      !allowedHosts.includes(smtp.host.toLowerCase())
    ) {
      throw new BadRequestException(
        'This SMTP host is not enabled for this deployment',
      );
    }

    if (!smtp.host || !smtp.username || !smtp.password) {
      log.status = EmailStatus.FAILED;
      log.error = 'SMTP settings not configured';
      await log.save();
      throw new BadRequestException('SMTP delivery is not configured');
    }

    const transporter = nodemailer.createTransport({
      disableFileAccess: true,
      disableUrlAccess: true,
      requireTLS: process.env.NODE_ENV === 'production',
      connectionTimeout: 15000,
      socketTimeout: 30000,
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.username,
        pass: smtp.password,
      },
    });

    try {
      const subject = parseTemplate(template.subject, log.payload || {}, false);
      const body = parseTemplate(template.body, log.payload || {});

      await this.abuse.emailDelivery(getTenantContext()!.tenantId);
      const finalRestriction = await this.recipientRestriction(
        log.to,
        log.purpose === 'PROMOTIONAL' || template.type === 'PROMOTIONAL',
      );
      if (finalRestriction) {
        log.status = EmailStatus.SUPPRESSED;
        log.error = finalRestriction;
        await log.save();
        return;
      }
      await transporter.sendMail({
        from: `"${smtp.fromName}" <${smtp.fromEmail}>`,
        to: log.to,
        subject,
        html: body,
      });

      log.status = EmailStatus.SENT;
      log.subject = subject;
      await log.save();
    } catch (error: any) {
      if (error instanceof HttpException && error.getStatus() === 429)
        throw error;
      log.status = EmailStatus.FAILED;
      log.error = 'Email delivery failed';
      await log.save();
      throw new Error('Email delivery failed');
    }
  }
}
