import mongoose, { Schema, Types } from 'mongoose';
import { runWithTenant } from './tenant-context';
import { tenantIsolationPlugin } from './tenant-isolation.plugin';

function runPre(schema: Schema, name: string, context: any) {
  try {
    const hooks = (schema as any).s.hooks._pres.get(name) || [];
    const hook = hooks.find(
      (candidate: any) =>
        candidate.fn.name === 'tenantIsolationQueryHook' ||
        candidate.fn.name === 'tenantIsolationAggregateHook',
    );
    if (!hook) throw new Error(`Tenant isolation hook not found for ${name}`);
    return Promise.resolve(hook.fn.call(context));
  } catch (error) {
    return Promise.reject(error);
  }
}

describe('tenantIsolationPlugin', () => {
  const tenantA = new Types.ObjectId();
  const tenantB = new Types.ObjectId();
  const officeA = new Types.ObjectId();
  const officeB = new Types.ObjectId();

  it('adds authenticated tenant scope to reads and rejects a caller-supplied different tenant', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`LeadIsolation${Date.now()}`, schema);
    const query = model.find({ status: 'open' });
    await runWithTenant({ tenantId: tenantA.toString() }, () =>
      runPre(schema, 'find', query),
    );
    expect(query.getFilter()).toEqual({ status: 'open', tenantId: tenantA });

    const forged = model.find({ tenantId: tenantB });
    await expect(
      runWithTenant({ tenantId: tenantA.toString() }, () =>
        runPre(schema, 'find', forged),
      ),
    ).rejects.toThrow(
      'Tenant filter does not match the authenticated tenant context',
    );

    const deleteQuery = model.deleteOne({ _id: new Types.ObjectId() });
    await runWithTenant({ tenantId: tenantA.toString() }, () =>
      runPre(schema, 'deleteOne', deleteQuery),
    );
    expect(deleteQuery.getFilter().tenantId).toEqual(tenantA);
  });

  it('limits office-scoped reads and rejects writes to an unassigned office', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`OfficeIsolation${Date.now()}`, schema);
    const query = model.find({ status: 'open' });
    await runWithTenant(
      {
        tenantId: tenantA.toString(),
        officeIds: [officeA.toString()],
        allOffices: false,
      },
      () => runPre(schema, 'find', query),
    );
    expect(query.getFilter()).toEqual({
      status: 'open',
      tenantId: tenantA,
      officeId: { $in: [officeA] },
    });

    const update = model.updateOne(
      { _id: new Types.ObjectId() },
      { $set: { officeId: officeB } },
    );
    await expect(
      runWithTenant(
        {
          tenantId: tenantA.toString(),
          officeIds: [officeA.toString()],
          allOffices: false,
        },
        () => runPre(schema, 'updateOne', update),
      ),
    ).rejects.toThrow('Office is outside the authenticated membership scope');
  });

  it('scopes aggregate pipelines and blocks cross-collection writes', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`AggregateIsolation${Date.now()}`, schema);
    const aggregate = model.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    await runWithTenant({ tenantId: tenantA.toString() }, () =>
      runPre(schema, 'aggregate', aggregate),
    );
    expect(aggregate.pipeline()[0]).toEqual({ $match: { tenantId: tenantA } });

    const lookup = model.aggregate([
      {
        $lookup: {
          from: 'contacts',
          localField: '_id',
          foreignField: 'leadId',
          as: 'contacts',
        },
      },
    ]);
    await runWithTenant({ tenantId: tenantA.toString() }, () =>
      runPre(schema, 'aggregate', lookup),
    );
    expect((lookup.pipeline() as any)[1].$lookup.pipeline[0]).toEqual({
      $match: { tenantId: tenantA },
    });

    const out = model.aggregate([{ $out: 'exported_leads' }]);
    await expect(
      runWithTenant({ tenantId: tenantA.toString() }, () =>
        runPre(schema, 'aggregate', out),
      ),
    ).rejects.toThrow(
      'Tenant-scoped aggregation cannot write to another collection',
    );
  });
  it('does not restrict aggregates for members with all-office access', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`AllOfficeIsolation${Date.now()}`, schema);
    const aggregate = model.aggregate([{ $count: 'total' }]);
    await runWithTenant(
      {
        tenantId: String(tenantA),
        allOffices: true,
        officeIds: [String(officeA)],
      },
      () => runPre(schema, 'aggregate', aggregate),
    );
    expect(aggregate.pipeline()[0]).toEqual({ $match: { tenantId: tenantA } });
    const denied = model.aggregate([{ $count: 'total' }]);
    await runWithTenant(
      { tenantId: String(tenantA), allOffices: false, officeIds: [] },
      () => runPre(schema, 'aggregate', denied),
    );
    expect(denied.pipeline()[0]).toEqual({
      $match: { tenantId: tenantA, officeId: { $in: [] } },
    });
  });

  it('keeps optional unique fields optional and preserves zero-second TTL indexes', () => {
    const schema = new Schema(
      { phone: String, expiresAt: Date },
      { collection: 'users' },
    );
    schema.index({ phone: 1 }, { unique: true, sparse: true });
    schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    tenantIsolationPlugin(schema);
    expect(schema.indexes()).toContainEqual([
      { tenantId: 1, phone: 1 },
      {
        unique: true,
        partialFilterExpression: {
          phone: { $exists: true },
          tenantId: { $exists: true },
        },
      },
    ]);
    expect(schema.indexes()).toContainEqual([
      { expiresAt: 1 },
      { expireAfterSeconds: 0 },
    ]);
  });

  it('rejects removal or renaming of ownership fields', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`OwnershipIsolation${Date.now()}`, schema);
    for (const update of [
      { $unset: { tenantId: '' } },
      { $rename: { tenantId: 'oldTenant' } },
    ]) {
      await expect(
        runWithTenant({ tenantId: String(tenantA) }, () =>
          runPre(schema, 'updateOne', model.updateOne({}, update)),
        ),
      ).rejects.toThrow('Tenant ownership');
    }
  });

  it('rejects null tenant ownership in update assignments', async () => {
    const schema = new Schema({}, { collection: 'leads' });
    tenantIsolationPlugin(schema);
    const model = mongoose.model(`NullOwnershipIsolation${Date.now()}`, schema);
    await expect(
      runWithTenant({ tenantId: String(tenantA) }, () =>
        runPre(
          schema,
          'updateOne',
          model.updateOne({}, { $set: { tenantId: null } }),
        ),
      ),
    ).rejects.toThrow('different tenant');
  });
});
