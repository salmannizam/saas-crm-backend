import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Connection, Schema, Types } from 'mongoose';
import { getTenantContext } from './tenant-context';

const INDUSTRY_COLLECTIONS = new Set([
  'booking_locks',
  'clinic_availability',
  'clinic_appointments',
  'properties',
  'buyer_requirements',
  'property_site_visits',
]);
const TENANT_COLLECTIONS = new Set([
  'activities',
  'audit_logs',
  'comments',
  'contacts',
  'customers',
  'deals',
  'catalog_items',
  'email_logs',
  'offices',
  'email_templates',
  'files',
  'follow_ups',
  'integrations',
  'invoices',
  'leads',
  'notes',
  'notifications',
  'quotations',
  'roles',
  'saved_filters',
  'settings',
  'tags',
  'tasks',
  'users',
  ...INDUSTRY_COLLECTIONS,
]);
const OFFICE_SCOPED_COLLECTIONS = new Set([
  'activities',
  'comments',
  'contacts',
  'customers',
  'deals',
  'files',
  'follow_ups',
  'invoices',
  'leads',
  'notes',
  'quotations',
  'tasks',
  'clinic_appointments',
  'properties',
  'buyer_requirements',
  'property_site_visits',
]);

function currentTenantId() {
  const tenantId = getTenantContext()?.tenantId;
  return tenantId ? new Types.ObjectId(tenantId) : null;
}

function applyTenantFilter(query: any, collection: string) {
  const tenantId = currentTenantId();
  if (!tenantId) return; // Auth/bootstrap and tenant context endpoints are deliberately unscoped.
  const filter = query.getFilter();
  if (filter.tenantId && String(filter.tenantId) !== String(tenantId)) {
    throw new Error(
      'Tenant filter does not match the authenticated tenant context',
    );
  }
  const scope = getTenantContext();
  const scoped =
    OFFICE_SCOPED_COLLECTIONS.has(collection) && scope?.allOffices === false;
  const officeIds = (scope?.officeIds || []).map(
    (id) => new Types.ObjectId(id),
  );
  if (
    scoped &&
    filter.officeId &&
    officeIds.length &&
    !officeIds.some((id) => String(id) === String(filter.officeId))
  ) {
    throw new Error(
      'Office filter is outside the authenticated membership scope',
    );
  }
  query.setQuery({
    ...filter,
    tenantId,
    ...(scoped && { officeId: { $in: officeIds } }),
  });
}

function addPipelineTenantMatch(
  pipeline: any[],
  tenantId: Types.ObjectId,
  officeIds?: Types.ObjectId[],
  collection?: string,
) {
  const match = {
    $match: {
      tenantId,
      ...(collection && OFFICE_SCOPED_COLLECTIONS.has(collection) && officeIds
        ? { officeId: { $in: officeIds } }
        : {}),
    },
  };
  const first = pipeline[0];
  const mustRemainFirst =
    first &&
    ('$geoNear' in first || '$search' in first || '$vectorSearch' in first);
  pipeline.splice(mustRemainFirst ? 1 : 0, 0, match);

  for (const stage of pipeline) {
    if (stage.$lookup) {
      if (!stage.$lookup.pipeline) stage.$lookup.pipeline = [];
      addPipelineTenantMatch(
        stage.$lookup.pipeline,
        tenantId,
        officeIds,
        stage.$lookup.from,
      );
    }
    if (stage.$unionWith && typeof stage.$unionWith === 'object') {
      stage.$unionWith.pipeline ||= [];
      addPipelineTenantMatch(
        stage.$unionWith.pipeline,
        tenantId,
        officeIds,
        stage.$unionWith.coll,
      );
    } else if (typeof stage.$unionWith === 'string') {
      stage.$unionWith = {
        coll: stage.$unionWith,
        pipeline: [
          {
            $match: {
              tenantId,
              ...(OFFICE_SCOPED_COLLECTIONS.has(stage.$unionWith) && officeIds
                ? { officeId: { $in: officeIds } }
                : {}),
            },
          },
        ],
      };
    }
    if (stage.$graphLookup) {
      stage.$graphLookup.restrictSearchWithMatch = {
        ...(stage.$graphLookup.restrictSearchWithMatch || {}),
        tenantId,
        ...(OFFICE_SCOPED_COLLECTIONS.has(stage.$graphLookup.from) && officeIds
          ? { officeId: { $in: officeIds } }
          : {}),
      };
    }
    if (stage.$facet) {
      for (const facet of Object.values(stage.$facet) as any[][])
        addPipelineTenantMatch(facet, tenantId, officeIds, collection);
    }
    if (stage.$out || stage.$merge) {
      throw new Error(
        'Tenant-scoped aggregation cannot write to another collection',
      );
    }
  }
}

// Validate only supplied reference fields; reads use the same tenant/office scope.
async function validateReferences(schema: Schema, model: any, values: any) {
  if (!currentTenantId() || !model?.db || !values) return;
  for (const [key, path] of Object.entries(schema.paths) as Array<
    [string, any]
  >) {
    const ref = path.options?.ref;
    if (typeof ref !== 'string' || values[key] == null || !model.db.models[ref])
      continue;
    const target = model.db.models[ref];
    if (!TENANT_COLLECTIONS.has(target.collection.name)) continue;
    const id = values[key]?._id || values[key];
    if (!Types.ObjectId.isValid(id) || !(await target.exists({ _id: id }))) {
      throw new BadRequestException(
        `${key} is unavailable in this company or office`,
      );
    }
  }
}

export function tenantIsolationPlugin(schema: Schema) {
  const collection = schema.options.collection;
  if (!collection || !TENANT_COLLECTIONS.has(collection)) return;

  // Industry models have no identity/bootstrap use. Missing context must never expose them.
  const industryCollection = INDUSTRY_COLLECTIONS.has(collection);
  const scopedTenantId = () => {
    const tenantId = currentTenantId();
    if (!tenantId && industryCollection)
      throw new ForbiddenException(
        'Company context is required for industry records',
      );
    return tenantId;
  };
  schema.add({
    tenantId: {
      type: Schema.Types.ObjectId,
      ref: 'Tenant',
      required: industryCollection,
    },
  });
  if (OFFICE_SCOPED_COLLECTIONS.has(collection))
    schema.add({
      officeId: { type: Schema.Types.ObjectId, ref: 'Office', required: false },
    });

  // Preserve existing indexes while making each ordinary/unique lookup begin with tenantId.
  const indexes = schema.indexes();
  schema.clearIndexes();
  const tenantIndexes = new Map<string, { keys: any; options: any }>();
  for (const [keys, options] of indexes) {
    let compoundKeys = keys;
    const compoundOptions: any = { ...options };
    if ((options as any).expireAfterSeconds === undefined) {
      compoundKeys = 'tenantId' in keys ? keys : { tenantId: 1, ...keys };
      if (compoundOptions.unique) {
        // A compound sparse index would index every row because tenantId exists.
        // Preserve the original optional-key condition in a partial index.
        const sparseFields = compoundOptions.sparse
          ? Object.fromEntries(
              Object.keys(keys)
                .filter((key) => key !== 'tenantId')
                .map((key) => [key, { $exists: true }]),
            )
          : {};
        delete compoundOptions.sparse;
        compoundOptions.partialFilterExpression = {
          ...sparseFields,
          ...(compoundOptions.partialFilterExpression || {}),
          tenantId: { $exists: true },
        };
      }
    }
    const signature = JSON.stringify(compoundKeys);
    const existing = tenantIndexes.get(signature);
    tenantIndexes.set(signature, {
      keys: compoundKeys,
      options: existing
        ? { ...existing.options, ...compoundOptions }
        : compoundOptions,
    });
  }
  for (const index of tenantIndexes.values())
    schema.index(index.keys as any, index.options);
  if (!indexes.length) schema.index({ tenantId: 1 });
  if (OFFICE_SCOPED_COLLECTIONS.has(collection))
    schema.index({ tenantId: 1, officeId: 1 });

  if (industryCollection) {
    // Required tenant ownership must be stamped before Mongoose validates a new document.
    (schema.pre as any)('validate', function () {
      const tenantId = scopedTenantId();
      if (this.tenantId && String(this.tenantId) !== String(tenantId))
        throw new ForbiddenException(
          'Cannot save a record for a different tenant',
        );
      this.tenantId = tenantId;
    });
  }

  (schema.pre as any)('save', async function () {
    const tenantId = scopedTenantId();
    if (!tenantId) return;
    const doc = this as any;
    if (doc.tenantId && String(doc.tenantId) !== String(tenantId)) {
      throw new Error('Cannot save a record for a different tenant');
    }
    doc.tenantId = tenantId;
    const scope = getTenantContext();
    if (
      scope &&
      OFFICE_SCOPED_COLLECTIONS.has(collection) &&
      scope.allOffices === false
    ) {
      if (!scope.officeIds?.length)
        throw new Error('Membership has no office access');
      if (!doc.officeId) doc.officeId = new Types.ObjectId(scope.officeIds[0]);
      if (!scope.officeIds.includes(String(doc.officeId)))
        throw new Error('Office is outside the authenticated membership scope');
    }
    const changed = Object.fromEntries(
      Object.keys(schema.paths)
        .filter((key) => doc.isModified(key))
        .map((key) => [key, doc.get(key)]),
    );
    await validateReferences(schema, doc.constructor, changed);
  });

  (schema.pre as any)(
    [
      'find',
      'findOne',
      'count',
      'countDocuments',
      'estimatedDocumentCount',
      'distinct',
      'update',
      'updateOne',
      'updateMany',
      'replaceOne',
      'findOneAndUpdate',
      'findOneAndReplace',
      'findOneAndDelete',
      'deleteOne',
      'deleteMany',
    ],
    async function tenantIsolationQueryHook() {
      const tenantId = scopedTenantId();
      if (this.op === 'estimatedDocumentCount') {
        if (tenantId)
          throw new Error('Use countDocuments for tenant-scoped collections');
        return;
      }
      const update = (this as any).getUpdate?.();
      if (tenantId && Array.isArray(update)) {
        throw new Error(
          'Pipeline updates are not supported for tenant-scoped collections',
        );
      }
      for (const values of [update, update?.$set, update?.$setOnInsert]) {
        if (
          tenantId &&
          values &&
          Object.prototype.hasOwnProperty.call(values, 'tenantId') &&
          String(values.tenantId) !== String(tenantId)
        ) {
          throw new Error('Cannot write a record for a different tenant');
        }
      }
      if (
        tenantId &&
        (Object.prototype.hasOwnProperty.call(
          update?.$unset || {},
          'tenantId',
        ) ||
          Object.prototype.hasOwnProperty.call(
            update?.$rename || {},
            'tenantId',
          ) ||
          Object.values(update?.$rename || {}).includes('tenantId'))
      )
        throw new Error('Tenant ownership cannot be removed from a record');
      const scope = getTenantContext();
      if (
        tenantId &&
        scope?.allOffices === false &&
        OFFICE_SCOPED_COLLECTIONS.has(collection)
      ) {
        if (
          Object.prototype.hasOwnProperty.call(
            update?.$unset || {},
            'officeId',
          ) ||
          Object.prototype.hasOwnProperty.call(
            update?.$rename || {},
            'officeId',
          ) ||
          Object.values(update?.$rename || {}).includes('officeId')
        )
          throw new Error('Office ownership cannot be removed from a record');
        for (const values of [update, update?.$set, update?.$setOnInsert]) {
          if (
            values &&
            Object.prototype.hasOwnProperty.call(values, 'officeId') &&
            !scope.officeIds?.includes(String(values.officeId))
          )
            throw new Error(
              'Office is outside the authenticated membership scope',
            );
        }
      }
      if (
        tenantId &&
        ['replaceOne', 'findOneAndReplace'].includes((this as any).op)
      ) {
        (this as any).setUpdate({ ...update, tenantId });
      }
      applyTenantFilter(this, collection);
      if (update)
        await validateReferences(schema, (this as any).model, {
          ...update,
          ...update.$setOnInsert,
          ...update.$set,
        });
    },
  );

  (schema.pre as any)('insertMany', async function (documents: any[]) {
    const tenantId = scopedTenantId();
    if (!tenantId) return;
    for (const doc of documents) {
      if (doc.tenantId && String(doc.tenantId) !== String(tenantId)) {
        throw new Error('Cannot insert a record for a different tenant');
      }
      doc.tenantId = tenantId;
      const scope = getTenantContext();
      if (
        scope &&
        OFFICE_SCOPED_COLLECTIONS.has(collection) &&
        scope.allOffices === false
      ) {
        if (!scope.officeIds?.length)
          throw new Error('Membership has no office access');
        if (!doc.officeId)
          doc.officeId = new Types.ObjectId(scope.officeIds[0]);
        if (!scope.officeIds.includes(String(doc.officeId)))
          throw new Error(
            'Office is outside the authenticated membership scope',
          );
      }
      await validateReferences(schema, this, doc);
    }
  });

  // Mongoose bulk operations bypass the ordinary query and document hooks above.
  // No application path currently needs bulk writes for tenant collections, so
  // fail closed until an operation-aware tenant-safe bulk implementation exists.
  (schema.pre as any)('bulkWrite', function () {
    if (scopedTenantId()) {
      throw new Error(
        'bulkWrite is not supported for tenant-scoped collections',
      );
    }
  });

  (schema.pre as any)('aggregate', function tenantIsolationAggregateHook() {
    const tenantId = scopedTenantId();
    if (!tenantId) return;
    const scope = getTenantContext();
    const officeIds =
      scope?.allOffices === false
        ? (scope.officeIds || []).map((id) => new Types.ObjectId(id))
        : undefined;
    addPipelineTenantMatch(this.pipeline(), tenantId, officeIds, collection);
  });
}

export function installTenantIsolation(connection: Connection) {
  connection.plugin(tenantIsolationPlugin);
}
