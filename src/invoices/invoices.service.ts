import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { hasCompanyRecordAccess } from '../common/security/record-access';
import { SettingsService } from '../settings/settings.service';
import { literalSearch } from '../common/security/query-safety.pipe';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Invoice,
  InvoiceDocument,
  InvoiceStatus,
} from './schemas/invoice.schema';
import { CreateInvoiceDto } from './dto/create-invoice.dto';
import { UpdateInvoiceDto } from './dto/update-invoice.dto';
import { UsersService } from '../users/users.service';
import { ActivitiesService } from '../activities/activities.service';
import { ActivityType } from 'src/activities/schemas/activity.schema';
import { Quotation } from '../quotations/schemas/quotation.schema';

@Injectable()
export class InvoicesService {
  constructor(
    private readonly settings: SettingsService,
    @InjectModel(Invoice.name)
    private invoiceModel: Model<InvoiceDocument>,
    @InjectModel(Quotation.name) private quotations: Model<Quotation>,
    private usersService: UsersService,
    private activitiesService: ActivitiesService,
    private readonly businessAudit: AuditLogsService,
  ) {}

  async update(
    id: string,
    data: UpdateInvoiceDto,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.invoiceModel,
      id,
      userId,
      'INVOICES',
      'Invoice',
      'UPDATE',
      () => this.updateRecord(id, data, userId, currentUser),
    );
  }

  async recordPayment(
    id: string,
    amount: number,
    userId: string,
    currentUser?: any,
  ) {
    return this.businessAudit.mutate(
      this.invoiceModel,
      id,
      userId,
      'INVOICES',
      'Invoice',
      'PAYMENT',
      () => this.recordPaymentRecord(id, amount, userId, currentUser),
    );
  }

  async delete(id: string, userId: string, currentUser?: any) {
    return this.businessAudit.mutate(
      this.invoiceModel,
      id,
      userId,
      'INVOICES',
      'Invoice',
      'DELETE',
      () => this.deleteRecord(id, userId, currentUser),
    );
  }

  private async generateInvoiceNumber(): Promise<string> {
    const date = new Date();
    const prefix = `INV-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;

    const lastInvoice = await this.invoiceModel
      .findOne({ invoiceNumber: { $regex: `^${prefix}` } })
      .sort({ invoiceNumber: -1 })
      .exec();

    let sequence = 1;
    if (lastInvoice) {
      const lastSequence = parseInt(
        lastInvoice.invoiceNumber.split('-')[2],
        10,
      );
      sequence = lastSequence + 1;
    }

    return `${prefix}-${String(sequence).padStart(4, '0')}`;
  }

  async create(data: CreateInvoiceDto, currentUser: any) {
    const quotation = data.quotationId
      ? await this.quotations.findById(data.quotationId).lean().exec()
      : null;
    if (data.quotationId && !quotation)
      throw new NotFoundException('Quotation not found');
    if (quotation && quotation.customerId.toString() !== data.customerId)
      throw new BadRequestException(
        'Invoice customer must match the quotation customer',
      );
    if (
      quotation &&
      data.currency &&
      data.currency.toUpperCase() !== quotation.currency.toUpperCase()
    )
      throw new BadRequestException(
        'Invoice currency must match the quotation currency',
      );
    const amount = quotation ? quotation.totalAmount : data.amount;
    if (!Number.isFinite(amount) || amount < 0)
      throw new BadRequestException(
        'Invoice amount must be a valid non-negative amount',
      );
    const paidAmount =
      data.status === InvoiceStatus.PAID && data.paidAmount === undefined
        ? amount
        : (data.paidAmount ?? 0);
    if (!Number.isFinite(paidAmount) || paidAmount < 0 || paidAmount > amount)
      throw new BadRequestException(
        'Paid amount must be between zero and the invoice amount',
      );
    const balanceDue = amount - paidAmount;

    // Auto-set status based on payment
    let status = data.status || InvoiceStatus.DRAFT;
    if (balanceDue === 0 && paidAmount > 0) {
      status = InvoiceStatus.PAID;
    } else if (paidAmount > 0 && balanceDue > 0) {
      status = InvoiceStatus.PARTIALLY_PAID;
    }
    if (data.status === InvoiceStatus.PAID) status = InvoiceStatus.PAID;
    if (status === InvoiceStatus.PAID && paidAmount !== amount)
      throw new BadRequestException(
        'A paid invoice must have its full amount recorded as paid',
      );
    if (
      status === InvoiceStatus.PARTIALLY_PAID &&
      (paidAmount <= 0 || balanceDue <= 0)
    )
      throw new BadRequestException(
        'A partially paid invoice needs a payment below the full amount',
      );

    const generatedNumber = !data.invoiceNumber;
    let invoice: InvoiceDocument | undefined;
    let invoiceNumber = data.invoiceNumber || '';
    for (let attempt = 0; attempt < 3; attempt++) {
      invoiceNumber =
        data.invoiceNumber || (await this.generateInvoiceNumber());
      try {
        invoice = await this.invoiceModel.create({
          invoiceNumber,
          customerId: new Types.ObjectId(data.customerId),
          quotationId: data.quotationId
            ? new Types.ObjectId(data.quotationId)
            : undefined,
          items: quotation?.items || [],
          subtotal: quotation?.subtotal,
          tax: quotation?.tax,
          discount: quotation?.discount,
          amount,
          paidAmount,
          balanceDue,
          status,
          dueDate: data.dueDate ? new Date(data.dueDate) : undefined,
          createdBy: new Types.ObjectId(currentUser.userId),
          currency:
            quotation?.currency ||
            data.currency ||
            (await this.settings.getSettings()).data.currency,
          notes: data.notes,
          paidAt: status === InvoiceStatus.PAID ? new Date() : undefined,
        });
        break;
      } catch (error: any) {
        if (error?.code !== 11000 || !generatedNumber || attempt === 2)
          throw new ConflictException(
            'Invoice number already exists or could not be reserved',
          );
      }
    }
    if (!invoice)
      throw new ConflictException(
        'Could not reserve a unique invoice number. Retry the save.',
      );

    await this.activitiesService.log({
      type: ActivityType.INVOICE_CREATED,
      userId: new Types.ObjectId(currentUser.userId),
      entityId: invoice._id,
      entityType: 'Invoice',
      metadata: { invoiceNumber, amount: data.amount },
    });

    return {
      success: true,
      message: 'Invoice created successfully',
      data: invoice,
    };
  }

  async findAll(query: any = {}, currentUser?: any) {
    const {
      page = 1,
      limit = 10,
      status,
      customerId,
      quotationId,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = query;

    const filter: any = {};

    // Hierarchy filter
    if (hasCompanyRecordAccess(currentUser)) {
      // Company record access; tenant and office filters still apply
    } else if (currentUser?.canViewHierarchy) {
      const subordinateIds = await this.usersService.getSubordinateIds(
        currentUser.userId,
      );
      const allowedIds = [currentUser.userId, ...subordinateIds];
      filter.createdBy = {
        $in: allowedIds.map((id: string) => new Types.ObjectId(id)),
      };
    } else if (currentUser) {
      filter.createdBy = new Types.ObjectId(currentUser.userId);
    }

    if (status) filter.status = status;
    if (customerId) filter.customerId = new Types.ObjectId(customerId);
    if (quotationId) filter.quotationId = new Types.ObjectId(quotationId);

    if (search) {
      filter.$or = [
        { invoiceNumber: { $regex: literalSearch(search), $options: 'i' } },
        { notes: { $regex: literalSearch(search), $options: 'i' } },
      ];
    }

    const skip = (Number(page) - 1) * Number(limit);

    const [data, total] = await Promise.all([
      this.invoiceModel
        .find(filter)
        .populate('customerId', 'name email company')
        .populate('quotationId', 'quotationNumber totalAmount')
        .populate('createdBy', 'firstName lastName email')
        .sort({ [sortBy]: sortOrder === 'desc' ? -1 : 1 })
        .skip(skip)
        .limit(Number(limit))
        .exec(),

      this.invoiceModel.countDocuments(filter),
    ]);

    return {
      success: true,
      data: {
        items: data,
        meta: {
          total,
          page: Number(page),
          limit: Number(limit),
          totalPages: Math.ceil(total / limit),
        },
      },
    };
  }

  async findOne(id: string, currentUser?: any) {
    const invoice = await this.invoiceModel
      .findById(id)
      .populate('customerId', 'name email company')
      .populate('quotationId', 'quotationNumber totalAmount status')
      .populate('createdBy', 'firstName lastName email')
      .exec();

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = invoice.createdBy?._id?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException('You do not have access to this invoice');
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = invoice.createdBy?._id?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to this invoice',
          );
        }
      }
    }

    return {
      success: true,
      data: invoice,
    };
  }

  private async updateRecord(
    id: string,
    data: UpdateInvoiceDto,
    userId: string,
    currentUser?: any,
  ) {
    // Check access
    await this.findOne(id, currentUser);
    const existingInvoice = await this.invoiceModel.findById(id).lean();
    const quotationId = data.quotationId;
    const quotation = quotationId
      ? await this.quotations.findById(quotationId).lean()
      : null;
    if (quotationId && !quotation)
      throw new NotFoundException('Quotation not found');
    const customerId =
      data.customerId || existingInvoice?.customerId?.toString();
    if (quotation && quotation.customerId.toString() !== customerId)
      throw new BadRequestException(
        'Invoice customer must match the quotation customer',
      );
    if (
      quotation &&
      data.currency &&
      data.currency.toUpperCase() !== quotation.currency.toUpperCase()
    )
      throw new BadRequestException(
        'Invoice currency must match the quotation currency',
      );

    if (
      existingInvoice?.items?.length &&
      !quotation &&
      ((data.amount !== undefined && data.amount !== existingInvoice.amount) ||
        (data.currency && data.currency !== existingInvoice.currency))
    )
      throw new BadRequestException(
        'Invoice line snapshots fix the amount and currency; explicitly select a replacement quotation to revise them',
      );
    const updateData: any = { updatedAt: new Date() };
    if (quotation) {
      updateData.items = quotation.items;
      updateData.subtotal = quotation.subtotal;
      updateData.tax = quotation.tax;
      updateData.discount = quotation.discount;
    }

    if (data.customerId)
      updateData.customerId = new Types.ObjectId(data.customerId);
    if (data.quotationId)
      updateData.quotationId = new Types.ObjectId(data.quotationId);
    if (quotation) updateData.currency = quotation.currency;
    else if (data.currency) updateData.currency = data.currency;
    if (data.notes !== undefined) updateData.notes = data.notes;
    if (data.dueDate) updateData.dueDate = new Date(data.dueDate);

    // Recalculate if amount or paidAmount changed
    if (
      data.amount !== undefined ||
      data.paidAmount !== undefined ||
      quotation
    ) {
      const existing = await this.invoiceModel.findById(id);
      const amount = quotation
        ? quotation.totalAmount
        : data.amount !== undefined
          ? data.amount
          : existing?.amount;
      const paidAmount =
        data.paidAmount !== undefined ? data.paidAmount : existing?.paidAmount;
      if (
        !Number.isFinite(amount) ||
        amount < 0 ||
        !Number.isFinite(paidAmount) ||
        paidAmount < 0 ||
        paidAmount > amount
      )
        throw new BadRequestException(
          'Paid amount must be between zero and the invoice amount',
        );
      if (
        quotation &&
        data.amount !== undefined &&
        data.amount !== quotation.totalAmount
      )
        throw new BadRequestException(
          'Invoice amount must match the linked quotation total',
        );

      updateData.amount = amount;
      updateData.paidAmount = paidAmount;
      updateData.balanceDue = amount - paidAmount;

      // Auto-update status
      if (updateData.balanceDue === 0 && paidAmount > 0) {
        updateData.status = InvoiceStatus.PAID;
        updateData.paidAt = new Date();
      } else if (paidAmount > 0 && updateData.balanceDue > 0) {
        updateData.status = InvoiceStatus.PARTIALLY_PAID;
        updateData.paidAt = undefined;
      } else {
        updateData.paidAt = undefined;
        if (!data.status) updateData.status = InvoiceStatus.DRAFT;
      }
    }

    // Manual status override
    if (data.status) {
      updateData.status = data.status;
      if (data.status === InvoiceStatus.PAID) {
        updateData.paidAt = new Date();
        const existing = await this.invoiceModel.findById(id);
        updateData.paidAmount = existing?.amount;
        updateData.balanceDue = 0;
      }
    }

    const invoice = await this.invoiceModel
      .findByIdAndUpdate(id, updateData, { returnDocument: 'after' })
      .populate('customerId', 'name email company');

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    await this.activitiesService.log({
      type: ActivityType.INVOICE_UPDATED,
      userId: new Types.ObjectId(userId),
      entityId: invoice._id,
      entityType: 'Invoice',
      metadata: { invoiceNumber: invoice.invoiceNumber },
    });

    return {
      success: true,
      message: 'Invoice updated successfully',
      data: invoice,
    };
  }

  private async recordPaymentRecord(
    id: string,
    amount: number,
    userId: string,
    currentUser?: any,
  ) {
    if (!Number.isFinite(amount) || amount <= 0)
      throw new BadRequestException('Payment must be a positive amount');
    // Check access
    await this.findOne(id, currentUser);

    const invoice = await this.invoiceModel.findById(id);
    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    const newPaidAmount = (invoice.paidAmount || 0) + amount;

    if (newPaidAmount > invoice.amount) {
      throw new BadRequestException('Payment amount exceeds invoice amount');
    }

    const balanceDue = invoice.amount - newPaidAmount;
    let status = InvoiceStatus.PARTIALLY_PAID;
    let paidAt = undefined;

    if (balanceDue === 0) {
      status = InvoiceStatus.PAID;
      paidAt = new Date();
    }

    const updated = await this.invoiceModel.findOneAndUpdate(
      {
        _id: id,
        paidAmount: invoice.paidAmount,
        amount: invoice.amount,
        status: invoice.status,
      },
      {
        paidAmount: newPaidAmount,
        balanceDue,
        status,
        paidAt,
        updatedAt: new Date(),
      },
      { returnDocument: 'after' },
    );

    if (!updated)
      throw new ConflictException(
        'Invoice changed while recording payment; reload it before retrying',
      );

    await this.activitiesService.log({
      type: ActivityType.INVOICE_PAID,
      userId: new Types.ObjectId(userId),
      entityId: invoice._id,
      entityType: 'Invoice',
      metadata: { paymentAmount: amount, newBalance: balanceDue },
    });

    return {
      success: true,
      message: `Payment of ${amount} recorded successfully`,
      data: updated,
    };
  }

  private async deleteRecord(id: string, userId: string, currentUser?: any) {
    const invoice = await this.invoiceModel.findById(id);

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    // Check access
    if (currentUser && !hasCompanyRecordAccess(currentUser)) {
      const isOwner = invoice.createdBy?.toString() === currentUser.userId;

      if (!isOwner && !currentUser.canViewHierarchy) {
        throw new ForbiddenException(
          'You do not have access to delete this invoice',
        );
      }

      if (!isOwner && currentUser.canViewHierarchy) {
        const subordinateIds = await this.usersService.getSubordinateIds(
          currentUser.userId,
        );
        const createdById = invoice.createdBy?.toString();

        if (!subordinateIds.includes(createdById)) {
          throw new ForbiddenException(
            'You do not have access to delete this invoice',
          );
        }
      }
    }

    await this.invoiceModel.findByIdAndDelete(id);

    await this.activitiesService.log({
      type: ActivityType.INVOICE_DELETED,
      userId: new Types.ObjectId(userId),
      entityId: invoice._id,
      entityType: 'Invoice',
      metadata: { invoiceNumber: invoice.invoiceNumber },
    });

    return {
      success: true,
      message: 'Invoice deleted successfully',
    };
  }

  // Get invoices for a specific customer
  async findByCustomer(customerId: string, currentUser?: any) {
    return this.findAll({ customerId, limit: 100 }, currentUser);
  }

  // Get invoices for a specific quotation
  async findByQuotation(quotationId: string, currentUser?: any) {
    return this.findAll({ quotationId, limit: 100 }, currentUser);
  }

  // Get overdue invoices
  async getOverdue(currentUser?: any) {
    return this.findAll(
      { status: InvoiceStatus.OVERDUE, limit: 100 },
      currentUser,
    );
  }
}
