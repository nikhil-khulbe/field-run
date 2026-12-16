/**
 * Demo mode for a public copy. Every visitor gets a private sandbox (a dispatcher, two agents
 * and sample jobs) so nobody sees anyone else's location, photos or signatures, and nobody can
 * spoil anyone else's data. A sandbox is deleted after a day.
 */
import {
  offsetNorth,
  type DemoSession,
  type JobStatus,
} from "@fieldrun/shared";
import bcrypt from "bcryptjs";
import { randomInt, randomUUID } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { issueTokens } from "../auth";
import { HttpError } from "../errors";
import { Job, LocationPoint, Operation, Sandbox, User } from "../models";
import { nextRev } from "./jobs";
import {
  deleteUploads,
  SAMPLE_PHOTO_KEY,
  SAMPLE_SIGNATURE_KEY,
} from "./uploads";

export const SANDBOX_HOURS = 24;
export const MAX_SANDBOXES = 300;
export const MAX_SANDBOX_JOBS = 30;

const DEFAULT_CENTER = { lat: 28.6139, lng: 77.209 };
/** No look-alike characters: visitors type these on a phone. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

const code = (length: number) =>
  Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

interface Sample {
  title: string;
  customer: string;
  north: number;
  east: number;
  status: JobStatus;
  /** When it is scheduled, in minutes from now. Finished jobs are in the past. */
  minutes: number;
  agent?: 1;
  note?: string;
}

/** The first job sits where the visitor is, so they can check in without moving. */
const SAMPLES: Sample[] = [
  {
    title: "Router installation",
    customer: "Asha Traders",
    north: 0,
    east: 0,
    status: "ASSIGNED",
    minutes: 0,
  },
  {
    title: "Meter inspection",
    customer: "Verma Residence",
    north: 140,
    east: 0,
    status: "ASSIGNED",
    minutes: 45,
  },
  {
    title: "Parcel delivery",
    customer: "Blue Lotus Cafe",
    north: 220,
    east: 180,
    status: "STARTED",
    minutes: 90,
  },
  {
    title: "AC service",
    customer: "Sunrise Clinic",
    north: -300,
    east: 120,
    status: "CHECKED_IN",
    minutes: 135,
  },
  {
    title: "Water purifier filter",
    customer: "Mehta Family",
    north: 420,
    east: -260,
    status: "COMPLETED",
    minutes: -180,
    note: "Filter replaced. Customer asked for a reminder in six months.",
  },
  {
    title: "Document pickup",
    customer: "Kite Legal",
    north: -500,
    east: -350,
    status: "COMPLETED",
    minutes: -120,
  },
  {
    title: "Set-top box swap",
    customer: "Green Park Hostel",
    north: 650,
    east: 400,
    status: "ASSIGNED",
    minutes: 60,
    agent: 1,
  },
  {
    title: "CCTV check",
    customer: "Om Jewellers",
    north: -800,
    east: 500,
    status: "CANCELLED",
    minutes: -60,
  },
];

export async function createSandbox(
  center = DEFAULT_CENTER,
): Promise<DemoSession> {
  if ((await Sandbox.countDocuments()) >= MAX_SANDBOXES)
    throw new HttpError(503, "DEMO_FULL");

  const workspace = code(8);
  const password = code(8);
  const passwordHash = await bcrypt.hash(password, 10);
  const user = (name: string, role: "AGENT" | "DISPATCHER") => ({
    _id: new Types.ObjectId(),
    email: `${name}-${workspace}@fieldrun.demo`,
    passwordHash,
    role,
    workspace,
  });
  const dispatcher = user("boss", "DISPATCHER");
  const agents = [user("demo", "AGENT"), user("helper", "AGENT")];

  const metersPerLngDegree = 111_320 * Math.cos((center.lat * Math.PI) / 180);
  const spot = (north: number, east: number) => ({
    lat: offsetNorth(center, north).lat,
    lng: center.lng + east / metersPerLngDegree,
  });
  const now = Date.now();

  // Recorded first, so cleanup also finds a sandbox that was only half made.
  await Sandbox.create({ _id: workspace, createdAt: new Date(now) });
  await User.create([dispatcher, ...agents]);

  await mongoose.connection.transaction(async (session) => {
    for (const [index, sample] of SAMPLES.entries()) {
      const { lat, lng } = spot(sample.north, sample.east);
      const agent = agents[sample.agent ?? 0]!;
      const at = new Date(now - (SAMPLES.length - index) * 10 * 60 * 1000);
      const checkedIn =
        sample.status === "CHECKED_IN" || sample.status === "COMPLETED";
      await Job.create(
        [
          {
            workspace,
            title: sample.title,
            customerName: sample.customer,
            address: `${index + 1} Field Road, demo area`,
            location: { type: "Point", coordinates: [lng, lat] },
            scheduledFor: new Date(now + sample.minutes * 60 * 1000),
            assignedTo: agent._id,
            status: sample.status,
            rev: await nextRev(session),
            notes: sample.note
              ? [
                  {
                    id: randomUUID(),
                    text: sample.note,
                    createdAt: at,
                    authorId: agent._id,
                  },
                ]
              : [],
            ...(checkedIn
              ? {
                  startedAt: at,
                  checkIn: {
                    occurredAt: at,
                    receivedAt: at,
                    lat,
                    lng,
                    distanceM: 12,
                    accuracyM: 8,
                  },
                }
              : {}),
            ...(sample.status === "STARTED" ? { startedAt: at } : {}),
            ...(sample.status === "COMPLETED"
              ? {
                  completion: {
                    occurredAt: at,
                    photoKeys: [SAMPLE_PHOTO_KEY],
                    signatureKey: SAMPLE_SIGNATURE_KEY,
                  },
                }
              : {}),
          },
        ],
        { session },
      );
    }
  });

  // So the dashboard has an agent on the map from the start.
  const helper = spot(380, 300);
  await LocationPoint.create({
    pointId: randomUUID(),
    agentId: agents[1]!._id,
    point: { type: "Point", coordinates: [helper.lng, helper.lat] },
    accuracy: 10,
    recordedAt: new Date(now),
  });

  const session = (u: typeof dispatcher) =>
    issueTokens({ id: String(u._id), email: u.email, role: u.role }, workspace);
  return {
    dispatcher: session(dispatcher),
    agent: session(agents[0]!),
    password,
    expiresAt: new Date(now + SANDBOX_HOURS * 60 * 60 * 1000).toISOString(),
  };
}

/** Removes sandboxes older than a day, with everything their visitors added. */
export async function removeExpiredSandboxes(
  now = Date.now(),
): Promise<number> {
  const expired = await Sandbox.find({
    createdAt: { $lt: new Date(now - SANDBOX_HOURS * 60 * 60 * 1000) },
  }).lean();

  let removed = 0;
  for (const { _id: workspace } of expired) {
    try {
      const jobs = await Job.find({ workspace }, { _id: 1 }).lean();
      // Files first: if this fails, the sandbox stays and is tried again.
      for (const job of jobs) await deleteUploads(String(job._id));

      const users = await User.find({ workspace }, { _id: 1 }).lean();
      const ids = users.map((u) => u._id);
      await Operation.deleteMany({ agentId: { $in: ids } });
      await LocationPoint.deleteMany({ agentId: { $in: ids } });
      await Job.deleteMany({ workspace });
      await User.deleteMany({ workspace });
      await Sandbox.deleteOne({ _id: workspace });
      removed += 1;
    } catch (error) {
      console.error(`Could not remove demo sandbox ${workspace}:`, error);
    }
  }
  return removed;
}
