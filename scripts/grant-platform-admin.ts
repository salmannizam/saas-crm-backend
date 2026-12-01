import 'dotenv/config';
import 'reflect-metadata';
import mongoose from 'mongoose';
import { AccountSchema } from '../src/identity/schemas/account.schema';
import { PlatformStaffSchema } from '../src/platform/schemas/platform.schema';

async function main() {
    const uri = process.env.MONGODB_URI;
    const email = process.env.PLATFORM_ADMIN_EMAIL?.trim().toLowerCase();
    if (!uri || !email) throw new Error('Set MONGODB_URI and PLATFORM_ADMIN_EMAIL before running this bootstrap command');
    await mongoose.connect(uri);
    try {
        const accounts = mongoose.model('Account', AccountSchema);
        const staff = mongoose.model('PlatformStaff', PlatformStaffSchema);
        if (await staff.exists({ role: 'platform_admin', active: true })) {
            throw new Error('An active platform administrator already exists; use the guarded platform staff endpoint to grant additional access');
        }
        const account: any = await accounts.findOne({ email }).select('_id status emailVerified').lean().exec();
        if (!account) throw new Error(`No account found for ${email}; create and verify the account first`);
        if (account.status !== 'active') throw new Error('Cannot grant platform access to a suspended account');
        if (!account.emailVerified) throw new Error('Cannot grant platform access to an unverified email address');
        await staff.updateOne({ accountId: account._id }, { $set: { role: 'platform_admin', active: true } }, { upsert: true, runValidators: true });
        process.stdout.write(`Granted platform_admin to ${email}\n`);
    } finally {
        await mongoose.disconnect();
    }
}

main().catch((error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
