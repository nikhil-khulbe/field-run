import { canCancel } from '@fieldrun/shared';
import { Router, type Request } from 'express';
import mongoose, { isValidObjectId, Types } from 'mongoose';
import { z } from 'zod';
import { requireRole } from '../auth';
import { HttpError } from '../errors';
import { Job, LocationPoint, User } from '../models';
import { nextRev, toJobDto, type StoredJob } from '../services/jobs';
import { MAX_SANDBOX_JOBS } from '../services/demo';
import type { Notifier } from '../services/notify';
import { viewUrl } from '../services/uploads';

const objectId = z.string().refine((id) => isValidObjectId(id), 'Invalid id');

const jobFields = {
  title: z.string().trim().min(1).max(120),
  customerName: z.string().trim().min(1).max(120),
  address: z.string().trim().min(1).max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  scheduledFor: z.iso.datetime(),
  assignedTo: objectId,
};

const createSchema = z.object(jobFields);
const updateSchema = z
  .object({ ...jobFields, status: z.literal('CANCELLED') })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');

/**
 * A dispatcher only ever sees their own workspace. Real dispatchers have no name on theirs,
 * which also keeps demo sandboxes out of their list.
 */
const mine = (req: Request) => ({ workspace: req.workspace ?? null });

async function requireAgent(id: string, req: Request) {
  if (!(await User.exists({ _id: id, role: 'AGENT', ...mine(req) }))) {
    throw new HttpError(400, 'UNKNOWN_AGENT');
  }
}

const adminJob = (job: StoredJob) => ({
  ...toJobDto(job),
  assignedTo: String(job.assignedTo),
  hasProof: Boolean(job.completion),
});

export function adminRoutes(notify: Notifier) {
  const router = Router();
  router.use(requireRole('DISPATCHER'));

  router.get('/jobs', async (req, res) => {
    const jobs = await Job.find(mine(req)).sort({ scheduledFor: 1 }).limit(500).lean();
    res.json({ jobs: jobs.map(adminJob) });
  });

  router.post('/jobs', async (req, res) => {
    const { lat, lng, ...body } = createSchema.parse(req.body);
    await requireAgent(body.assignedTo, req);
    if (req.workspace && (await Job.countDocuments(mine(req))) >= MAX_SANDBOX_JOBS) {
      throw new HttpError(409, 'DEMO_LIMIT');
    }

    let created: StoredJob | undefined;
    await mongoose.connection.transaction(async (session) => {
      const [job] = await Job.create(
        [
          {
            ...body,
            workspace: req.workspace,
            assignedTo: new Types.ObjectId(body.assignedTo),
            scheduledFor: new Date(body.scheduledFor),
            location: { type: 'Point', coordinates: [lng, lat] },
            rev: await nextRev(session),
          },
        ],
        { session },
      );
      created = job!.toObject();
    });

    void notify(body.assignedTo, {
      title: 'New job',
      body: body.title,
      data: { jobId: String(created!._id) },
    });
    res.status(201).json({ job: adminJob(created!) });
  });

  router.patch('/jobs/:id', async (req, res) => {
    const id = objectId.parse(req.params.id);
    const body = updateSchema.parse(req.body);
    if (body.assignedTo) await requireAgent(body.assignedTo, req);

    let updated: StoredJob | undefined;
    let previousAgent = '';
    await mongoose.connection.transaction(async (session) => {
      const job = await Job.findOne({ _id: id, ...mine(req) }).session(session);
      if (!job) throw new HttpError(404, 'NOT_FOUND');
      if (!canCancel(job.status)) throw new HttpError(409, 'JOB_CLOSED');

      previousAgent = String(job.assignedTo);
      if (body.assignedTo && body.assignedTo !== previousAgent) {
        const history = new Set(job.assignmentHistory.map(String)).add(previousAgent);
        job.assignmentHistory = [...history].map((agent) => new Types.ObjectId(agent));
        job.assignedTo = new Types.ObjectId(body.assignedTo);
      }
      if (body.title) job.title = body.title;
      if (body.customerName) job.customerName = body.customerName;
      if (body.address) job.address = body.address;
      if (body.scheduledFor) job.scheduledFor = new Date(body.scheduledFor);
      if (body.lat !== undefined || body.lng !== undefined) {
        const [lng, lat] = job.location.coordinates;
        job.location = { type: 'Point', coordinates: [body.lng ?? lng, body.lat ?? lat] };
      }
      if (body.status) job.status = body.status;
      job.rev = await nextRev(session);
      await job.save({ session });
      updated = job.toObject();
    });

    const job = updated!;
    const assignee = String(job.assignedTo);
    const data = { jobId: id };
    const title = body.status ? 'Job cancelled' : 'Job updated';
    void notify(assignee, { title, body: job.title, data });
    if (previousAgent !== assignee) {
      void notify(previousAgent, { title: 'Job reassigned', body: job.title, data });
    }
    res.json({ job: adminJob(job) });
  });

  // Asked for one job at a time: the links expire, and would make the list look changed.
  router.get('/jobs/:id/proof', async (req, res) => {
    const job = await Job.findOne({ _id: objectId.parse(req.params.id), ...mine(req) }).lean();
    if (!job?.completion) throw new HttpError(404, 'NOT_FOUND');
    const { occurredAt, photoKeys, signatureKey } = job.completion;
    res.json({
      completedAt: occurredAt.toISOString(),
      photos: photoKeys.map(viewUrl).filter((url) => url !== null),
      signature: viewUrl(signatureKey),
    });
  });

  router.get('/agents', async (req, res) => {
    const agents = await User.find({ role: 'AGENT', ...mine(req) }).lean();
    res.json({ agents: agents.map((a) => ({ id: String(a._id), email: a.email })) });
  });

  router.get('/agents/locations', async (req, res) => {
    const agents = await User.find({ role: 'AGENT', ...mine(req) }, { _id: 1 }).lean();
    const latest = await LocationPoint.aggregate<{
      _id: Types.ObjectId;
      point: { coordinates: [number, number] };
      recordedAt: Date;
    }>([
      { $match: { agentId: { $in: agents.map((a) => a._id) } } },
      { $sort: { agentId: 1, recordedAt: -1 } },
      {
        $group: {
          _id: '$agentId',
          point: { $first: '$point' },
          recordedAt: { $first: '$recordedAt' },
        },
      },
    ]);
    res.json({
      locations: latest.map((l) => ({
        agentId: String(l._id),
        lng: l.point.coordinates[0],
        lat: l.point.coordinates[1],
        recordedAt: l.recordedAt.toISOString(),
      })),
    });
  });

  return router;
}
