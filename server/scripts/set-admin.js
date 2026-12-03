
import { connectDb, disconnectDb } from '../src/config/db.js';
import { User } from '../src/models/index.js';

const email = process.argv[2]?.trim().toLowerCase();
const confirmed = process.argv.includes('--confirm');

if (!email || !confirmed) {
  console.error(
    'Usage: node scripts/set-admin.js <email> --confirm',
  );
  process.exitCode = 1;
} else {
  try {
    await connectDb();

    const user = await User.findOne({ email });

    if (!user) {
      throw new Error('No registered user found with this email.');
    }

    if (user.role === 'admin') {
      console.log('This user is already an admin.');
    } else {
      user.role = 'admin';
      await user.save();

      console.log(`Admin role assigned successfully to ${user.email}`);
    }
  } catch (error) {
    console.error('Admin setup failed:', error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDb();
  }
}