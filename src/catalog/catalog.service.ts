import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ENTITLEMENT_DEFINITIONS,
  EntitlementDefinition,
  PLAN_BUSINESS_TYPES,
} from './catalog.constants';
import { CreatePlanDto } from './dto/create-plan.dto';
import { Plan } from './schemas/plan.schema';
import { Product } from './schemas/product.schema';

const INITIAL_PRODUCTS = [
  {
    code: 'CRM',
    name: 'CRM',
    description: 'Customer relationship management for your company.',
    status: 'available',
    sortOrder: 1,
  },
  {
    code: 'HRMS',
    name: 'HRMS',
    description: 'Human resource management for your company.',
    status: 'coming_soon',
    sortOrder: 2,
  },
  {
    code: 'NIVAASPAY',
    name: 'NivaasPay',
    description: 'Payments and financial operations for your company.',
    status: 'coming_soon',
    sortOrder: 3,
  },
];

@Injectable()
export class CatalogService {
  constructor(
    @InjectModel(Product.name) private readonly productModel: Model<Product>,
    @InjectModel(Plan.name) private readonly planModel: Model<Plan>,
  ) {}

  async onModuleInit() {
    for (const product of INITIAL_PRODUCTS) {
      await this.productModel.updateOne(
        { code: product.code },
        { $setOnInsert: product },
        { upsert: true, setDefaultsOnInsert: true },
      );
    }
  }

  async listProducts() {
    return this.productModel
      .find({ status: { $ne: 'disabled' } })
      .sort({ sortOrder: 1, name: 1 })
      .lean()
      .exec();
  }

  async listPlans(productCode?: string, businessType?: string) {
    const filter: any = { status: 'published' };
    if (productCode) filter.productCode = productCode.trim().toUpperCase();
    if (businessType) filter.eligibleBusinessTypes = businessType;
    return this.planModel
      .find(filter)
      .select('-razorpayPlanId')
      .sort({ productCode: 1, sortOrder: 1, priceMinorUnits: 1, version: -1 })
      .lean()
      .exec();
  }

  async getPlan(id: string) {
    const plan = await this.planModel
      .findOne({ _id: id, status: 'published' })
      .lean()
      .exec();
    if (!plan) throw new NotFoundException('Published plan not found');
    return plan;
  }

  async getRazorpayPlanId(
    id: string,
    amountMinorUnits: number,
  ): Promise<string | undefined> {
    const plan = await this.planModel
      .findOne({ _id: id, razorpayPriceMinorUnits: amountMinorUnits })
      .select('razorpayPlanId')
      .lean()
      .exec();
    return plan?.razorpayPlanId;
  }

  async saveRazorpayPlanId(
    id: string,
    razorpayPlanId: string,
    amountMinorUnits: number,
  ): Promise<string> {
    await this.planModel
      .updateOne(
        {
          _id: id,
          $or: [
            { razorpayPlanId: { $exists: false } },
            { razorpayPlanId: null },
            { razorpayPriceMinorUnits: { $ne: amountMinorUnits } },
          ],
        },
        { $set: { razorpayPlanId, razorpayPriceMinorUnits: amountMinorUnits } },
      )
      .exec();
    const plan = await this.planModel
      .findOne({ _id: id, razorpayPriceMinorUnits: amountMinorUnits })
      .select('razorpayPlanId')
      .lean()
      .exec();
    return plan?.razorpayPlanId || razorpayPlanId;
  }

  /** Called by the platform catalog administration flow; each revision is a new immutable plan record. */
  async createPlanVersion(data: CreatePlanDto) {
    this.validateBusinessTypes(data.eligibleBusinessTypes);
    const productCode = data.productCode.trim().toUpperCase();
    if (
      !(await this.productModel.exists({
        code: productCode,
        status: { $ne: 'disabled' },
      }))
    )
      throw new BadRequestException('Plan product is unavailable');
    if (!/^[A-Z]{3}$/.test(data.currency))
      throw new BadRequestException('Currency must be a three-letter ISO code');
    if (data.trialPolicy?.enabled && data.billingInterval === 'one_time')
      throw new BadRequestException('Trials require a recurring plan');
    if (data.trialPolicy?.enabled && data.trialPolicy.days < 1)
      throw new BadRequestException(
        'Enabled trial periods must last at least one day',
      );
    const definitions = new Map<string, EntitlementDefinition>(
      ENTITLEMENT_DEFINITIONS.map((definition) => [definition.key, definition]),
    );
    const seen = new Set<string>();
    for (const entitlement of data.entitlements || []) {
      const definition = definitions.get(entitlement.key);
      if (
        !definition ||
        definition.type !== entitlement.type ||
        seen.has(entitlement.key)
      )
        throw new BadRequestException(
          `Invalid plan entitlement: ${entitlement.key}`,
        );
      seen.add(entitlement.key);
      if (
        entitlement.type === 'feature' &&
        typeof entitlement.value !== 'boolean'
      )
        throw new BadRequestException(
          `${entitlement.key} must use a boolean value`,
        );
      if (
        entitlement.type !== 'feature' &&
        (typeof entitlement.value !== 'number' ||
          !Number.isSafeInteger(entitlement.value) ||
          entitlement.value < 0)
      )
        throw new BadRequestException(
          `${entitlement.key} must use a non-negative number`,
        );
    }
    if (
      await this.planModel.exists({
        productCode,
        code: data.code,
        version: data.version,
      })
    )
      throw new BadRequestException(
        'That plan version already exists; create the next version instead',
      );
    if (data.supersedesPlanId) {
      const previous = await this.planModel
        .findOne({ _id: data.supersedesPlanId, productCode, code: data.code })
        .select('version')
        .lean()
        .exec();
      if (!previous)
        throw new BadRequestException(
          'The prior plan version must belong to the same product and plan',
        );
      if (data.version <= previous.version)
        throw new BadRequestException(
          'A new plan version must have a higher version number',
        );
    }
    return this.planModel.create({
      ...data,
      productCode,
      currency: data.currency.toUpperCase(),
      status: 'draft',
    });
  }

  async publishPlanVersion(id: string) {
    const plan = await this.planModel.findById(id).exec();
    if (!plan) throw new NotFoundException('Plan version not found');
    this.validateBusinessTypes(plan.eligibleBusinessTypes);
    if (plan.status !== 'draft')
      throw new BadRequestException(
        'Only draft plan versions can be published',
      );
    const duplicate = await this.planModel.exists({
      productCode: plan.productCode,
      code: plan.code,
      status: 'published',
    });
    if (duplicate)
      throw new BadRequestException(
        'Retire the currently published plan before publishing its replacement',
      );
    plan.status = 'published';
    await plan.save();
    return plan;
  }

  async retirePlanVersion(id: string) {
    const plan = await this.planModel.findById(id).exec();
    if (!plan) throw new NotFoundException('Plan version not found');
    if (plan.status !== 'published')
      throw new BadRequestException(
        'Only a published plan version can be retired',
      );
    plan.status = 'retired';
    await plan.save();
    return plan;
  }

  async assertEntitlement(planId: string, key: string, usage?: number) {
    const plan = await this.planModel
      .findOne({ _id: planId, status: 'published' })
      .lean()
      .exec();
    if (!plan)
      throw new NotFoundException({
        code: 'PLAN_UNAVAILABLE',
        message: 'The subscribed plan is unavailable',
      });
    const entitlement = (plan.entitlements || []).find(
      (item: any) => item.key === key,
    );
    const definition = ENTITLEMENT_DEFINITIONS.find((item) => item.key === key);
    if (!definition) throw new BadRequestException('Unknown entitlement');
    if (
      !entitlement ||
      (definition.type === 'feature' && entitlement.value !== true)
    ) {
      throw new ForbiddenException({
        code: 'ENTITLEMENT_NOT_INCLUDED',
        message: 'This feature is not included in the current plan',
        entitlement: key,
        productCode: plan.productCode,
      });
    }
    if (
      definition.type !== 'feature' &&
      typeof usage === 'number' &&
      usage > Number(entitlement.value)
    ) {
      throw new HttpException(
        {
          code: 'ENTITLEMENT_LIMIT_EXCEEDED',
          message: 'The plan limit has been reached',
          entitlement: key,
          limit: Number(entitlement.value),
          usage,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return {
      allowed: true,
      value: entitlement.value,
      planId: plan._id.toString(),
      productCode: plan.productCode,
    };
  }

  private validateBusinessTypes(value: unknown) {
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      new Set(value).size !== value.length ||
      value.some((type) => !PLAN_BUSINESS_TYPES.includes(type))
    ) {
      throw new BadRequestException(
        'Select at least one supported industry, without duplicates. For an older plan, create a new version with industry eligibility.',
      );
    }
  }

  listEntitlementDefinitions() {
    return ENTITLEMENT_DEFINITIONS;
  }
}
