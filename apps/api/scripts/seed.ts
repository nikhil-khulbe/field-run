// Creates 1 dispatcher, 2 agents and 10 jobs around a point:
//   SEED_LAT=.. SEED_LNG=.. npm run seed [-- --reset]
// Without --reset, existing jobs are left alone.
import { offsetNorth } from '@fieldrun/shared';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { config } from '../src/config';
import { Job, LocationPoint, Operation, prepareDatabase, User } from '../src/models';
import { nextRev } from '../src/services/jobs';

const center = {
  lat: Number(process.env.SEED_LAT || 28.6139),
  lng: Number(process.env.SEED_LNG || 77.209),
};
const password =
  process.env.SEED_PASSWORD || (config.NODE_ENV === 'production' ? '' : 'password123');

const SITES: [title: string, customer: string, north: number, east: number][] = [
  ['Router installation', 'Asha Traders', 0, 0],
  ['Meter inspection', 'Verma Residence', 140, 0],
  ['Parcel delivery', 'Blue Lotus Cafe', 220, 180],
  ['AC service', 'Sunrise Clinic', -300, 120],
  ['Water purifier filter', 'Mehta Family', 420, -260],
  ['Document pickup', 'Kite Legal', -500, -350],
  ['Set-top box swap', 'Green Park Hostel', 650, 400],
  ['CCTV check', 'Om Jewellers', -800, 500],
  ['Printer repair', 'City Public School', 900, -700],
  ['Solar panel survey', 'Rao Farmhouse', -1200, -900],
];

async function main() {
  if (!password) throw new Error('Set SEED_PASSWORD when seeding a production database');
  await mongoose.connect(config.MONGODB_URI);
  await prepareDatabase();

  const passwordHash = await bcrypt.hash(password, 10);
  const users = [
    ['dispatcher@fieldrun.test', 'DISPATCHER'],
    ['agent1@fieldrun.test', 'AGENT'],
    ['agent2@fieldrun.test', 'AGENT'],
  ] as const;
  for (const [email, role] of users) {
    await User.updateOne({ email }, { email, role, passwordHash }, { upsert: true });
  }
  const agents = await User.find({ role: 'AGENT' }).sort({ email: 1 });

  if (process.argv.includes('--reset')) {
    await Promise.all([Job.deleteMany({}), Operation.deleteMany({}), LocationPoint.deleteMany({})]);
  }
  if ((await Job.countDocuments()) > 0) {
    console.log('Jobs already exist. Pass --reset to replace them.');
  } else {
    const startOfDay = new Date();
    startOfDay.setHours(9, 0, 0, 0);
    const metersPerLngDegree = 111_320 * Math.cos((center.lat * Math.PI) / 180);
    for (const [index, [title, customerName, north, east]] of SITES.entries()) {
      const { lat } = offsetNorth(center, north);
      const lng = center.lng + east / metersPerLngDegree;
      await mongoose.connection.transaction(async (session) => {
        await Job.create(
          [
            {
              title,
              customerName,
              address: `${index + 1} Field Road, demo area`,
              location: { type: 'Point', coordinates: [lng, lat] },
              scheduledFor: new Date(startOfDay.getTime() + index * 45 * 60 * 1000),
              // The first eight go to agent1, so reassignment has somewhere to go.
              assignedTo: agents[index < 8 ? 0 : 1]!._id,
              rev: await nextRev(session),
            },
          ],
          { session },
        );
      });
    }
    console.log(`Created ${SITES.length} jobs around ${center.lat}, ${center.lng}`);
  }
  console.log(`Users: ${users.map(([email]) => email).join(', ')}`);
  await mongoose.disconnect();
}

main().catch(async (error: unknown) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
