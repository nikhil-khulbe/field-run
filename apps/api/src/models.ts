import { JOB_STATUSES, OP_TYPES, type JobStatus, type OpType } from '@fieldrun/shared';
import { model, Schema, type Types } from 'mongoose';

export interface UserDoc {
  email: string;
  passwordHash: string;
  role: 'AGENT' | 'DISPATCHER';
  pushToken?: string | null;
  /** Set only for demo sandbox accounts. Real accounts share the unnamed workspace. */
  workspace?: string;
}

const userSchema = new Schema<UserDoc>({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['AGENT', 'DISPATCHER'], required: true },
  pushToken: String,
  workspace: { type: String, index: true },
});

export interface NoteDoc {
  id: string;
  text: string;
  createdAt: Date;
  authorId: Types.ObjectId;
}

export interface JobDoc {
  workspace?: string;
  title: string;
  customerName: string;
  address: string;
  location: { type: 'Point'; coordinates: [number, number] };
  scheduledFor: Date;
  assignedTo: Types.ObjectId;
  assignmentHistory: Types.ObjectId[];
  status: JobStatus;
  rev: number;
  notes: NoteDoc[];
  startedAt?: Date;
  checkIn?: {
    occurredAt: Date;
    receivedAt: Date;
    lat: number;
    lng: number;
    distanceM: number;
    accuracyM: number;
  };
  completion?: { occurredAt: Date; photoKeys: string[]; signatureKey: string };
}

const noteSchema = new Schema<NoteDoc>(
  {
    id: { type: String, required: true },
    text: { type: String, required: true },
    createdAt: { type: Date, required: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { _id: false },
);

const jobSchema = new Schema<JobDoc>({
  workspace: String,
  title: { type: String, required: true },
  customerName: { type: String, required: true },
  address: { type: String, required: true },
  location: {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  scheduledFor: { type: Date, required: true },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  assignmentHistory: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  status: { type: String, enum: JOB_STATUSES, default: 'ASSIGNED', required: true },
  rev: { type: Number, required: true },
  notes: [noteSchema],
  startedAt: Date,
  checkIn: {
    type: new Schema(
      {
        occurredAt: Date,
        receivedAt: Date,
        lat: Number,
        lng: Number,
        distanceM: Number,
        accuracyM: Number,
      },
      { _id: false },
    ),
    required: false,
  },
  completion: {
    type: new Schema(
      { occurredAt: Date, photoKeys: [String], signatureKey: String },
      { _id: false },
    ),
    required: false,
  },
});
jobSchema.index({ location: '2dsphere' });
jobSchema.index({ workspace: 1, scheduledFor: 1 });
jobSchema.index({ assignedTo: 1, rev: 1 });
jobSchema.index({ assignmentHistory: 1, rev: 1 });

export interface OperationDoc {
  opId: string;
  agentId: Types.ObjectId;
  type: OpType;
  jobId: string;
  /** null when the op was applied. */
  code: string | null;
  occurredAt: Date;
  receivedAt: Date;
}

const operationSchema = new Schema<OperationDoc>({
  opId: { type: String, required: true, unique: true },
  agentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: OP_TYPES, required: true },
  jobId: { type: String, required: true },
  code: { type: String, default: null },
  occurredAt: { type: Date, required: true },
  receivedAt: { type: Date, required: true },
});

export interface LocationPointDoc {
  pointId: string;
  agentId: Types.ObjectId;
  point: { type: 'Point'; coordinates: [number, number] };
  accuracy: number;
  recordedAt: Date;
}

const locationPointSchema = new Schema<LocationPointDoc>({
  pointId: { type: String, required: true, unique: true },
  agentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  point: {
    type: { type: String, enum: ['Point'], required: true },
    coordinates: { type: [Number], required: true },
  },
  accuracy: { type: Number, required: true },
  recordedAt: { type: Date, required: true, expires: 7 * 24 * 60 * 60 },
});
locationPointSchema.index({ agentId: 1, recordedAt: -1 });

const counterSchema = new Schema<{ _id: string; value: number }>({
  _id: { type: String, required: true },
  value: { type: Number, required: true },
});

const sandboxSchema = new Schema<{ _id: string; createdAt: Date }>({
  _id: { type: String, required: true },
  createdAt: { type: Date, required: true, index: true },
});

export const Sandbox = model('Sandbox', sandboxSchema);
export const User = model('User', userSchema);
export const Job = model('Job', jobSchema);
export const Operation = model('Operation', operationSchema);
export const LocationPoint = model('LocationPoint', locationPointSchema);
export const Counter = model('Counter', counterSchema);

/** Collections and unique indexes must exist before the first transaction. */
export async function prepareDatabase(): Promise<void> {
  await Promise.all([
    User.init(),
    Job.init(),
    Operation.init(),
    LocationPoint.init(),
    Counter.init(),
    Sandbox.init(),
  ]);
  await Counter.updateOne({ _id: 'rev' }, { $setOnInsert: { value: 0 } }, { upsert: true });
}
