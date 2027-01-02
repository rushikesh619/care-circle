import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import type { Router, Request } from 'express';
import type { Filter } from 'mongodb';
import type { Auth, Scope, Authenticated, Id, Session, RequestContext } from './http-types.mts';
import {
  isRecord,
  type FileDescriptor,
  type TaskAccess,
  type DocumentAccess,
} from './domain-types.mts';
import { oid, tx, type Database } from './db.mts';
import { ensure } from './rules.mts';
import { dateOrders, listOrder, textSearch } from './list-order.mts';
import { activeScanner, acceptedScanFilter, scanAccepted } from './vault-scanner.mts';
import { dto, output } from './contracts.mts';
import {
  careService,
  id,
  same,
  clean,
  type GroupResource,
  type VersionedResource,
} from './care-service.mts';
import {
  canReadDocument,
  archiveManager,
  canBindTask,
  categories,
  documentDateInput,
} from './vault-rules.mts';
import { DateTime } from 'luxon';
import { vaultEnabled, presign, validateObject, content, exists } from './vault-storage.mts';
type UploadRow = VersionedResource &
  FileDescriptor & {
    uploadedBy: Id;
    state: string;
    stagingKey: string;
    expiresAt: Date;
    linkedTaskId?: Id;
    assignmentVersion?: number;
    scanState?: string;
    objectKey?: string;
    objectVersion?: string;
    committedDocId?: Id;
  };
type DocumentRow = VersionedResource &
  FileDescriptor &
  DocumentAccess & {
    uploadedBy: Id;
    objectKey: string;
    objectVersion: string;
    isArchived: boolean;
    linkedTaskId?: Id;
    assignmentVersion?: number;
    purgeAfter?: Date;
  };
type VaultContext = Pick<RequestContext, 'a' | 'g' | 's' | 'member'>;
type Candidate = Awaited<ReturnType<typeof validateObject>>;
function optionalId(value: unknown): Id | undefined {
  return value instanceof mongoose.Types.ObjectId ? value : undefined;
}
function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}
function optionalDate(value: unknown): Date | undefined {
  return value instanceof Date ? value : undefined;
}
function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
function uploadRow(r: GroupResource | null): UploadRow {
  ensure(
    r &&
      typeof r.version === 'number' &&
      r.uploadedBy instanceof mongoose.Types.ObjectId &&
      typeof r.state === 'string' &&
      typeof r.stagingKey === 'string' &&
      r.expiresAt instanceof Date &&
      typeof r.mimeType === 'string' &&
      typeof r.sizeBytes === 'number' &&
      typeof r.checksum === 'string',
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    ...r,
    version: r.version,
    uploadedBy: r.uploadedBy,
    state: r.state,
    stagingKey: r.stagingKey,
    expiresAt: r.expiresAt,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    checksum: r.checksum,
    linkedTaskId: optionalId(r.linkedTaskId),
    assignmentVersion: optionalNumber(r.assignmentVersion),
    scanState: optionalString(r.scanState),
    objectKey: optionalString(r.objectKey),
    objectVersion: optionalString(r.objectVersion),
    committedDocId: optionalId(r.committedDocId),
  };
}
function documentRow(r: GroupResource | null): DocumentRow {
  ensure(
    r &&
      typeof r.version === 'number' &&
      r.uploadedBy instanceof mongoose.Types.ObjectId &&
      typeof r.objectKey === 'string' &&
      typeof r.objectVersion === 'string' &&
      typeof r.isArchived === 'boolean' &&
      typeof r.mimeType === 'string' &&
      typeof r.sizeBytes === 'number' &&
      typeof r.checksum === 'string',
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  return {
    ...r,
    version: r.version,
    uploadedBy: r.uploadedBy,
    objectKey: r.objectKey,
    objectVersion: r.objectVersion,
    isArchived: r.isArchived,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    checksum: r.checksum,
    linkedTaskId: optionalId(r.linkedTaskId),
    assignmentVersion: optionalNumber(r.assignmentVersion),
    scanState: optionalString(r.scanState),
    purgeAfter: optionalDate(r.purgeAfter),
    purgedAt: optionalDate(r.purgedAt),
    purgingAt: optionalDate(r.purgingAt),
    sharedWithCaregivers: r.sharedWithCaregivers === true,
  };
}
function body(value: unknown): Record<string, unknown> {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}
function textField(value: Record<string, unknown>, key: string): string {
  const field = value[key];
  ensure(typeof field === 'string', 400, 'INVALID_REQUEST');
  return field;
}
export function mountVault(api: Router, db: Database, auth: Auth, scope: Scope) {
  const { c, opt, read, route, page, event, timeline, change } = careService(api, db, auth, scope);
  const doc = (r: unknown) => dto('Document', r),
    upload = (r: unknown) => dto('Upload', r);
  const candidates = new WeakMap<Request, Candidate>();
  const enabled = () => ensure(vaultEnabled(), 503, 'VAULT_NOT_CONFIGURED');
  const own = (x: VaultContext, u: UploadRow) =>
    ensure(same(u.uploadedBy, x.a.userId), 404, 'RESOURCE_NOT_FOUND');
  async function bound(x: VaultContext, row: GroupResource | null) {
    const u = uploadRow(row);
    own(x, u);
    ensure(+u.expiresAt > Date.now(), 410, 'UPLOAD_EXPIRED');
    if (x.member.role === 'CAREGIVER' || u.linkedTaskId) {
      const t =
        u.linkedTaskId &&
        (await c<TaskAccess & { _id: Id; groupId: Id }>('tasks').findOne(
          { _id: u.linkedTaskId, groupId: x.g },
          opt(x.s),
        ));
      ensure(
        typeof u.assignmentVersion === 'number' &&
          canBindTask(x.member.role, x.a.userId, t, u.assignmentVersion),
        403,
        'FORBIDDEN_RESOURCE_OWNER',
      );
    }
  }
  const readUpload = async <T,>(
    a: Authenticated,
    uid: Id,
    fn: (u: UploadRow, x: VaultContext) => Promise<T>,
  ) =>
    tx(async (s) => {
      const u = await c<UploadRow>('upload_sessions').findOne({ _id: uid }, opt(s));
      ensure(u && same(u.uploadedBy, a.userId), 404, 'RESOURCE_NOT_FOUND');
      const z = await scope(a, u.groupId, s);
      return fn(u, { a, g: u.groupId, s, ...z });
    });
  // Persist bound session with idempotent creation; issue fresh policy for same session only before its fixed expiration.
  route({
    path: '/groups/:groupId/documents/presign-upload',
    contract: '/groups/{groupId}/documents/presign-upload',
    operation: 'BEGIN_UPLOAD',
    collection: 'upload_sessions',
    schema: 'Upload',
    status: 201,
    authorize: enabled,
    project: async (row, x) => {
      const u = uploadRow(row);
      await bound(x, u);
      const result = upload(u);
      ensure(isRecord(result), 503, 'DEPENDENCY_UNAVAILABLE');
      if (u.state === 'PENDING') {
        const p = await presign(u);
        return output('Upload', { ...result, uploadUrl: p.url, formFields: p.fields });
      }
      return result;
    },
    apply: async (x, _, payload) => {
      const b = body(payload);
      ensure(typeof b.sizeBytes === 'number', 400, 'INVALID_REQUEST');
      ensure(!!b.linkedTaskId === (b.assignmentVersion !== undefined), 422, 'VALIDATION_FAILED');
      const u: UploadRow = {
        _id: id(),
        groupId: x.g,
        uploadedBy: x.a.userId,
        state: 'PENDING',
        version: 1,
        mimeType: textField(b, 'mimeType'),
        sizeBytes: b.sizeBytes,
        checksum: textField(b, 'checksum').toLowerCase(),
        stagingKey: 'staging/' + randomUUID(),
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 300000),
        ...(b.linkedTaskId
          ? {
              linkedTaskId: oid(b.linkedTaskId),
              assignmentVersion: optionalNumber(b.assignmentVersion),
            }
          : {}),
      };
      await bound(x, u);
      ensure(
        (await c('upload_sessions').countDocuments(
          {
            groupId: x.g,
            uploadedBy: x.a.userId,
            state: { $in: ['PENDING', 'UPLOADED', 'VALIDATED'] },
            expiresAt: { $gt: new Date() },
          },
          opt(x.s),
        )) < 5,
        429,
        'RATE_LIMITED',
      );
      await c('upload_sessions').insertOne(u, opt(x.s));
      return u;
    },
  });
  read('/groups/:groupId/vault-status', async (req, a, s) => {
    await scope(a, oid(req.params.groupId), s);
    return { enabled: vaultEnabled(), virusScanning: activeScanner() === 'clamav' };
  });
  read('/upload-sessions/:uploadId', async (req, a, s) => {
    const u = await c<UploadRow>('upload_sessions').findOne(
      { _id: oid(req.params.uploadId) },
      opt(s),
    );
    ensure(u && same(u.uploadedBy, a.userId), 404, 'RESOURCE_NOT_FOUND');
    await scope(a, u.groupId, s);
    return upload(
      +u.expiresAt <= Date.now() && u.state !== 'COMMITTED' ? { ...u, state: 'EXPIRED' } : u,
    );
  });
  // External scan/promotion happens before the fenced transaction; current session/task ownership is checked again by route().
  // Keep immutable candidate version in request-local state, never in user parameters.
  api.post('/upload-sessions/:uploadId/validate', async (req, _res, next) => {
    enabled();
    const a = await auth(req),
      uid = oid(req.params.uploadId);
    ensure(
      /^"[1-9][0-9]*"$/.test(req.get('If-Match') || '') &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          req.get('Idempotency-Key') || '',
        ),
      400,
      'INVALID_REQUEST',
    );
    const u = await readUpload(a, uid, async (u, x) => {
      await bound(x, u);
      return u;
    });
    if (u.state === 'PENDING' || u.state === 'UPLOADED') {
      ensure(
        u.version === Number((req.get('If-Match') ?? '').slice(1, -1)),
        409,
        'VERSION_CONFLICT',
      );
      candidates.set(req, await validateObject(u));
    }
    next();
  });
  route({
    path: '/upload-sessions/:uploadId/validate',
    operation: 'VALIDATE_UPLOAD',
    collection: 'upload_sessions',
    param: 'uploadId',
    schema: 'Upload',
    body: false,
    status: 202,
    authorize: bound,
    project: upload,
    apply: async (x, row) => {
      const u = uploadRow(row);
      const candidate = candidates.get(x.req);
      ensure(['PENDING', 'UPLOADED'].includes(u.state) && candidate, 409, 'INVALID_TRANSITION');
      return change(x, 'upload_sessions', u, {
        ...candidate,
        state: 'VALIDATED',
        validatedAt: new Date(),
      });
    },
  });
  route({
    path: '/groups/:groupId/documents',
    contract: '/groups/{groupId}/documents',
    operation: 'COMMIT_DOCUMENT',
    collection: 'medical_documents',
    schema: 'Document',
    status: 201,
    authorize: enabled,
    project: async (row, x) => {
      const d = documentRow(row);
      if (!canReadDocument(x.member.role, x.a.userId, d)) {
        ensure(
          same(d.uploadedBy, x.a.userId) &&
            x.req.method === 'POST' &&
            !d.isArchived &&
            d.linkedTaskId,
          404,
          'RESOURCE_NOT_FOUND',
        );
        const t = await c<TaskAccess & { _id: Id; groupId: Id }>('tasks').findOne(
          { _id: d.linkedTaskId, groupId: x.g },
          opt(x.s),
        );
        ensure(
          typeof d.assignmentVersion === 'number' &&
            canBindTask(x.member.role, x.a.userId, t, d.assignmentVersion),
          404,
          'RESOURCE_NOT_FOUND',
        );
      }
      return doc(d);
    },
    apply: async (x, _, payload) => {
      const b = body(payload);
      const u = await c<UploadRow>('upload_sessions').findOne(
        { _id: oid(b.uploadId), groupId: x.g },
        opt(x.s),
      );
      ensure(u, 404, 'RESOURCE_NOT_FOUND');
      await bound(x, u);
      ensure(
        u.state === 'VALIDATED' && scanAccepted(u.scanState) && u.objectVersion && u.objectKey,
        409,
        'UPLOAD_NOT_VALIDATED',
      );
      ensure(
        !b.sharedWithCaregivers || ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(x.member.role),
        403,
        'INSUFFICIENT_GROUP_ROLE',
      );
      ensure(!!b.summary === !!b.summaryProvenance, 422, 'VALIDATION_FAILED');
      ensure(x.group, 503, 'DEPENDENCY_UNAVAILABLE');
      // "Today" is judged in the circle's timezone, the same day the upload form offers.
      const today =
        DateTime.now().setZone(x.group.timezone).toISODate() ?? DateTime.utc().toISODate() ?? '';
      const documentDate = documentDateInput(b.documentDate, today);
      const now = new Date(),
        d = {
          _id: id(),
          groupId: x.g,
          uploadId: u._id,
          version: 1,
          title: clean(b.title, 1, 200),
          category: textField(b, 'category'),
          documentDate,
          mimeType: u.mimeType,
          sizeBytes: u.sizeBytes,
          checksum: u.checksum,
          objectKey: u.objectKey,
          objectVersion: u.objectVersion,
          scanState: u.scanState,
          uploadedBy: x.a.userId,
          isArchived: false,
          legalHold: false,
          sharedWithCaregivers: b.sharedWithCaregivers === true,
          createdAt: now,
          updatedAt: now,
          ...(b.summary
            ? { summary: clean(b.summary), summaryProvenance: textField(b, 'summaryProvenance') }
            : {}),
          ...(u.linkedTaskId
            ? { linkedTaskId: u.linkedTaskId, assignmentVersion: u.assignmentVersion }
            : {}),
        };
      await c('medical_documents').insertOne(d, opt(x.s));
      await change(x, 'upload_sessions', u, { state: 'COMMITTED', committedDocId: d._id });
      await timeline(x, 'DOCUMENT_UPLOADED', 'DOCUMENT', d, 'Document uploaded');
      await event(x, 'DOCUMENT_UPLOADED', 'DOCUMENT', d);
      return d;
    },
  });
  read('/groups/:groupId/documents', async (req, a, s) => {
    const g = oid(req.params.groupId),
      z = await scope(a, g, s),
      filter: Filter<GroupResource> = {
        scanState: acceptedScanFilter(),
        purgedAt: null,
        purgingAt: null,
      };
    ensure(
      req.query.archived === undefined ||
        (typeof req.query.archived === 'string' && ['true', 'false'].includes(req.query.archived)),
      400,
      'INVALID_REQUEST',
    );
    const archived = req.query.archived === 'true';
    filter.isArchived = archived;
    if (archived) {
      ensure(
        ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(z.member.role),
        403,
        'INSUFFICIENT_GROUP_ROLE',
      );
      if (z.member.role === 'FAMILY_MEMBER') filter.uploadedBy = a.userId;
    } else if (z.member.role === 'CAREGIVER') filter.sharedWithCaregivers = true;
    if (req.query.category) {
      ensure(
        typeof req.query.category === 'string' && categories.includes(req.query.category),
        400,
        'INVALID_REQUEST',
      );
      filter.category = req.query.category;
    }
    const title = textSearch(req.query.q);
    if (title) filter.title = title;
    const sort = listOrder(req.query.sort, dateOrders('createdAt'), 'newest');
    return page(
      req,
      { a, g, s, ...z, req },
      'medical_documents',
      filter,
      sort.field,
      (r) => (canReadDocument(z.member.role, a.userId, documentRow(r), archived) ? doc(r) : null),
      'DocumentPage',
      sort.order,
    );
  });
  async function scopedDoc(req: Request, a: Authenticated, s: Session, archived = false) {
    const d = await c<DocumentRow>('medical_documents').findOne(
      { _id: oid(req.params.docId) },
      opt(s),
    );
    ensure(d, 404, 'RESOURCE_NOT_FOUND');
    const z = await scope(a, d.groupId, s);
    ensure(canReadDocument(z.member.role, a.userId, d, archived), 404, 'RESOURCE_NOT_FOUND');
    return { d, x: { a, g: d.groupId, s, ...z, req } };
  }
  read('/documents/:docId', async (req, a, s) => doc((await scopedDoc(req, a, s, true)).d));
  api.get('/documents/:docId/content', async (req, res) => {
    const a = await auth(req);
    const initial = await tx(async (s) => (await scopedDoc(req, a, s)).d);
    const bytes = await content(initial);
    // Recheck membership and current document visibility after storage I/O, before releasing bytes.
    await tx(async (s) => {
      const { d, x } = await scopedDoc(req, a, s);
      ensure(
        d.version === initial.version && d.objectVersion === initial.objectVersion,
        409,
        'VERSION_CONFLICT',
      );
      await c('audit_logs').insertOne(
        {
          groupId: x.g,
          actorType: 'USER',
          actorId: a.userId,
          action: 'DOCUMENT_CONTENT_VIEWED',
          entityType: 'DOCUMENT',
          entityId: d._id,
          requestId: req.requestId,
          metadata: {},
          occurredAt: new Date(),
          createdAt: new Date(),
        },
        opt(s),
      );
    });
    const extensions: Record<string, string> = {
      'application/pdf': 'pdf',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    };
    res.set('Content-Type', initial.mimeType);
    res.set(
      'Content-Disposition',
      'attachment; filename="carecircle-document.' + extensions[initial.mimeType] + '"',
    );
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'no-store');
    res.send(bytes);
  });
  const manage = (x: RequestContext, row: VersionedResource | null) => {
    const d = documentRow(row);
    ensure(
      archiveManager(x.member.role, x.a.userId, d) &&
        !d.purgedAt &&
        !d.purgingAt &&
        scanAccepted(d.scanState),
      404,
      'RESOURCE_NOT_FOUND',
    );
  };
  const base = {
    collection: 'medical_documents',
    param: 'docId',
    schema: 'Document',
    project: doc,
    authorize: manage,
  };
  route({
    ...base,
    path: '/documents/:docId/sharing',
    contract: '/documents/{docId}/sharing',
    method: 'patch',
    operation: 'SHARE_DOCUMENT',
    apply: async (x, row, payload) => {
      const d = documentRow(row),
        b = body(payload);
      ensure(typeof b.sharedWithCaregivers === 'boolean', 400, 'INVALID_REQUEST');
      ensure(!d.isArchived, 409, 'INVALID_TRANSITION');
      const n = await change(x, 'medical_documents', d, {
        sharedWithCaregivers: b.sharedWithCaregivers,
      });
      await event(x, 'DOCUMENT_VISIBILITY_CHANGED', 'DOCUMENT', n);
      return n;
    },
  });
  route({
    ...base,
    path: '/documents/:docId',
    method: 'delete',
    operation: 'ARCHIVE_DOCUMENT',
    body: false,
    apply: async (x, row) => {
      const d = documentRow(row);
      ensure(!d.isArchived, 409, 'INVALID_TRANSITION');
      const now = new Date(),
        n = await change(x, 'medical_documents', d, {
          isArchived: true,
          archivedAt: now,
          archivedBy: x.a.userId,
          purgeAfter: new Date(+now + 30 * 86400000),
        });
      await event(x, 'DOCUMENT_ARCHIVED', 'DOCUMENT', n);
      return n;
    },
  });
  route({
    ...base,
    path: '/documents/:docId/restore',
    operation: 'RESTORE_DOCUMENT',
    body: false,
    apply: async (x, row) => {
      const d = documentRow(row);
      ensure(d.isArchived && d.purgeAfter && +d.purgeAfter > Date.now(), 410, 'DOCUMENT_PURGED');
      ensure(await exists(d), 410, 'DOCUMENT_PURGED');
      const n = await change(
        x,
        'medical_documents',
        d,
        { isArchived: false },
        { archivedAt: '', archivedBy: '', purgeAfter: '' },
      );
      await event(x, 'DOCUMENT_RESTORED', 'DOCUMENT', n);
      return n;
    },
  });
}
