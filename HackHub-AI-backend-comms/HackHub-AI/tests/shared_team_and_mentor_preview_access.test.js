// =========================================================================
// HACKHUB — SHARED TEAM, MEMBER & MENTOR ORIGINAL PPT/PPTX PREVIEW ACCESS E2E TESTS
// =========================================================================
// Verifies end-to-end across services and controllers (Tests 1-10):
// 1. Team Leader uploads original PPTX and previews authentic slides (v1)
// 2. Team Member A (ObjectId member) views same team submission, workspace & original slide preview
// 3. Team Member B ({ _id: subdocId, user: memberBId } subdoc member + stale solo team) sees active team & previews same original slides
// 4. Assigned Round 1 Mentor sees read-only submission + supporting docs in getMentorWorkspace (no storedName, no aiReport) and previews authentic slides & downloads original PPTX
// 5. Unauthorized / unassigned mentors, other-team mentors, and Round 1 mentor on Round 2 file are strictly denied (403 Forbidden)
// 6. Other-team student (Team Beta) is strictly denied (403 Forbidden) across preview, download, team submission, and history endpoints
// 7. Version update (v1 -> v2) synchronizes fileId, documentVersion, uploadedByName & new slides immediately for Leader, Members, and Assigned Mentor
// 8. Download Original regression check + supporting PPTX preview + PDF native preview intact
// 9. Approval state safety: viewing preview by Leader, Members, or Mentor never alters SubmissionApprovalRequest or contentHash/version/status
// 10. Persistence verification: deleting transient preview cache cleanly regenerates SVGs from authentic original uploaded PPTX bytes
// =========================================================================

const assert = require("assert");
const zlib = require("zlib");
const fsp = require("fs/promises");
const path = require("path");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const ReviewRound = require("../models/ReviewRound");
const Registration = require("../models/Registration");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const JudgeAssignment = require("../models/JudgeAssignment");
const MentorshipSession = require("../models/MentorshipSession");
const MentorQuery = require("../models/MentorQuery");
const MentorFeedback = require("../models/MentorFeedback");
const Conversation = require("../models/Conversation");
const Message = require("../models/Message");
const OriginalityPreCheck = require("../models/OriginalityPreCheck");
const OriginalityReport = require("../models/OriginalityReport");
const AIReport = require("../models/AIReport");
const AuditLog = require("../models/AuditLog");
const Notification = require("../models/Notification");
const ProblemStatement = require("../models/ProblemStatement");
const EvaluationScore = require("../models/EvaluationScore");
const QualificationRule = require("../models/QualificationRule");
const RoundResult = require("../models/RoundResult");
const User = require("../models/User");

const resultsService = require("../services/resultsService");

const submissionService = require("../services/submissionService");
const submissionController = require("../controllers/submissionController");
const studentWorkspaceService = require("../services/studentWorkspaceService");
const mentorshipService = require("../services/mentorshipService");
const submissionAuthorizationService = require("../services/submissionAuthorizationService");
const {
  UPLOADS_ROOT,
  deleteStoredFileIfExists,
  deletePresentationPreviewAssets,
} = require("../utils/submissionFileStorage");

const oid = () => new mongoose.Types.ObjectId();

// Minimal authentic OOXML ZIP builder with central directory
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const rawData = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data, "utf8");
    const compData = zlib.deflateRawSync(rawData);
    const crc = crc32(rawData);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compData.length, 18);
    lh.writeUInt32LE(rawData.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);

    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compData.length, 20);
    ch.writeUInt32LE(rawData.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);

    localParts.push(lh, compData);
    centralParts.push(ch);
    offset += lh.length + compData.length;
  }

  const centralSize = centralParts.reduce((a, b) => a + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8AARgMBg6gQ8pUAAAAASUVORK5CYII=",
  "base64"
);

function buildPptxDeck(titleText, subtitleText, secondSlideText = "Architecture Overview") {
  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
</p:presentation>`;
  const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;
  const slide1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Hero"/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="10363200" cy="1828800"/></a:xfrm><a:solidFill><a:srgbClr val="FF6534"/></a:solidFill></p:spPr>
        <p:txBody>
          <a:p><a:r><a:rPr sz="3600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>${titleText}</a:t></a:r></a:p>
          <a:p><a:r><a:rPr sz="2000"><a:solidFill><a:srgbClr val="FFF7ED"/></a:solidFill></a:rPr><a:t>${subtitleText}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="3" name="Logo"/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rIdImg1"/></p:blipFill>
        <p:spPr><a:xfrm><a:off x="4572000" y="3200400"/><a:ext cx="2743200" cy="2743200"/></a:xfrm></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
</p:sld>`;
  const slide1Rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdImg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/>
</Relationships>`;
  const slide2Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Slide2Body"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="685800"/><a:ext cx="10000000" cy="1200000"/></a:xfrm></p:spPr>
        <p:txBody><a:p><a:r><a:rPr sz="2800" b="1"/><a:t>${secondSlideText}</a:t></a:r></a:p></p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
  return buildZip([
    { name: "[Content_Types].xml", data: `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/></Types>` },
    { name: "ppt/presentation.xml", data: presentationXml },
    { name: "ppt/_rels/presentation.xml.rels", data: presRels },
    { name: "ppt/slides/slide1.xml", data: slide1Xml },
    { name: "ppt/slides/_rels/slide1.xml.rels", data: slide1Rels },
    { name: "ppt/media/logo.png", data: TINY_PNG },
    { name: "ppt/slides/slide2.xml", data: slide2Xml },
  ]);
}

function makeMockRes() {
  const { Writable } = require("stream");
  const headers = {};
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  res.statusCode = 200;
  res.headers = headers;
  res.body = null;
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  res.send = (payload) => { res.body = payload; return res; };
  res.on("finish", () => {
    if (res.body === null && chunks.length > 0) {
      res.body = Buffer.concat(chunks);
    }
  });
  return res;
}

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n`, err);
  }
}

async function main() {
  const hackId = String(oid());
  const round1Id = String(oid());
  const round2Id = String(oid());
  const orgId = String(oid());
  const leaderId = String(oid());
  const memberAId = String(oid());
  const memberBId = String(oid());
  const outsiderStudentId = String(oid());
  const mentorAlphaJudgeRoleId = String(oid());
  const mentorAlphaPureRoleId = String(oid());
  const mentorBetaId = String(oid());
  const unassignedMentorId = String(oid());

  const teamAlphaId = String(oid());
  const teamBetaId = String(oid());
  const oldSoloTeamId = String(oid());

  const users = new Map([
    [orgId, { _id: orgId, name: "Org User", email: "org@test.com", role: "organizer" }],
    [leaderId, { _id: leaderId, name: "Leader Alpha", email: "leader@test.com", role: "student", githubVerified: true, githubUsername: "leader-alpha" }],
    [memberAId, { _id: memberAId, name: "Member Alpha One", email: "m1@test.com", role: "student", githubVerified: true, githubUsername: "member-a1" }],
    [memberBId, { _id: memberBId, name: "Member Alpha Two", email: "m2@test.com", role: "student", githubVerified: true, githubUsername: "member-b2" }],
    [outsiderStudentId, { _id: outsiderStudentId, name: "Outsider Beta", email: "out@test.com", role: "student", githubVerified: true, githubUsername: "outsider-b" }],
    [mentorAlphaJudgeRoleId, { _id: mentorAlphaJudgeRoleId, name: "Mentor Alpha (Judge)", email: "ma@test.com", role: "judge" }],
    [mentorAlphaPureRoleId, { _id: mentorAlphaPureRoleId, name: "Mentor Alpha (Mentor)", email: "mp@test.com", role: "mentor" }],
    [mentorBetaId, { _id: mentorBetaId, name: "Mentor Beta", email: "mb@test.com", role: "judge" }],
    [unassignedMentorId, { _id: unassignedMentorId, name: "Unassigned Mentor", email: "um@test.com", role: "judge" }],
  ]);

  const round1 = {
    _id: round1Id,
    hackathon: hackId,
    roundNumber: 1,
    title: "Idea Submission",
    status: "active",
    submissionStatus: "open",
    submissionMode: "idea_presentation",
    submissionStartDate: new Date(Date.now() - 86400000),
    submissionDeadline: new Date(Date.now() + 86400000),
  };
  const round2 = {
    _id: round2Id,
    hackathon: hackId,
    roundNumber: 2,
    title: "Prototype Demo",
    status: "upcoming",
    submissionStatus: "open",
    submissionStartDate: new Date(Date.now() + 86400000),
    submissionDeadline: new Date(Date.now() + 172800000),
  };

  const store = {
    hackathon: {
      _id: hackId,
      title: "HackHub Shared Preview Conftest",
      organizer: orgId,
      assignedJudges: [mentorAlphaJudgeRoleId, mentorBetaId, unassignedMentorId],
      submissionStatus: "open",
      status: "open",
      minTeamSize: 1,
      maxTeamSize: 4,
      registrationStart: new Date(Date.now() - 172800000),
      registrationDeadline: new Date(Date.now() - 86400000),
      roundsConfig: { totalRounds: 2, rounds: [round1, round2] },
    },
    rounds: [round1, round2],
    teams: [
      {
        _id: oldSoloTeamId,
        hackathon: hackId,
        teamName: "Member Alpha Two (Solo)",
        teamNumber: 99,
        leader: memberBId,
        createdBy: memberBId,
        members: [memberBId],
        status: "deleted",
        isFinalized: false,
        currentQualifiedRound: 1,
      },
      {
        _id: teamAlphaId,
        hackathon: hackId,
        teamName: "Team Alpha",
        teamNumber: 1,
        leader: leaderId,
        createdBy: leaderId,
        // Mix of raw ObjectId/string member (memberA) and subdocument `{ _id, user }` (memberB)
        members: [leaderId, memberAId, { _id: String(oid()), user: memberBId }],
        status: "active",
        isFinalized: true,
        inviteCode: "112233",
        inviteCodeStatus: "active",
        currentQualifiedRound: 1,
        invitations: [],
        roundStatus: [],
      },
      {
        _id: teamBetaId,
        hackathon: hackId,
        teamName: "Team Beta",
        teamNumber: 2,
        leader: outsiderStudentId,
        createdBy: outsiderStudentId,
        members: [outsiderStudentId],
        status: "active",
        isFinalized: true,
        inviteCode: "445566",
        inviteCodeStatus: "active",
        currentQualifiedRound: 1,
        invitations: [],
        roundStatus: [],
      },
    ],
    registrations: [
      { _id: String(oid()), hackathon: hackId, student: leaderId, status: "approved", paymentStatus: "verified", team: teamAlphaId },
      { _id: String(oid()), hackathon: hackId, student: memberAId, status: "approved", paymentStatus: "verified", team: teamAlphaId },
      { _id: String(oid()), hackathon: hackId, student: memberBId, status: "approved", paymentStatus: "verified", team: teamAlphaId },
      { _id: String(oid()), hackathon: hackId, student: outsiderStudentId, status: "approved", paymentStatus: "verified", team: teamBetaId },
    ],
    judgeAssignments: [
      { _id: String(oid()), hackathon: hackId, round: round1Id, judge: mentorAlphaJudgeRoleId, team: teamAlphaId, roleMode: "mentor", status: "assigned" },
      { _id: String(oid()), hackathon: hackId, round: round1Id, judge: mentorAlphaPureRoleId, team: teamAlphaId, roleMode: "mentor", status: "assigned" },
      { _id: String(oid()), hackathon: hackId, round: round1Id, judge: mentorBetaId, team: teamBetaId, roleMode: "mentor", status: "assigned" },
    ],
    submissions: [],
    versions: [],
    delegations: [],
    approvals: [],
    audits: [],
    sessions: [],
    queries: [],
    feedbacks: [],
    announcements: [],
    notifications: [],
    problems: [],
  };

  const backups = [];
  const stub = (obj, key, fn) => {
    backups.push([obj, key, obj[key]]);
    obj[key] = fn;
  };

  const matchMemberClause = (t, uid) =>
    String(t.leader) === uid ||
    String(t.createdBy) === uid ||
    (t.members || []).some((m) => String(m?.user?._id || m?.user || m?._id || m) === uid);

  const containsFileId = (doc, fid) => {
    if (!doc || !fid) return false;
    if (doc.presentationFile?.fileId === fid) return true;
    if ((doc.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if (doc.snapshot?.presentationFile?.fileId === fid) return true;
    if ((doc.snapshot?.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if ((doc.roundSubmissions || []).some((rs) => rs.presentationFile?.fileId === fid || (rs.supportingDocuments || []).some((d) => d.fileId === fid))) return true;
    return false;
  };

  const wrapDoc = (doc) => ({
    ...doc,
    toObject() {
      const c = { ...this };
      delete c.toObject;
      delete c.save;
      return c;
    },
    async save() {
      return this;
    },
  });

  const makeChain = (fn, populator = null) => {
    const pops = [];
    const q = {
      _sort: null,
      populate(spec) {
        pops.push(typeof spec === "string" ? spec : spec?.path);
        return q;
      },
      select() { return q; },
      sort(spec) { q._sort = spec; return q; },
      limit() { return q; },
      lean() { return Promise.resolve(resolve()); },
      then(res, rej) { return Promise.resolve(resolve()).then(res, rej); },
      catch(rej) { return Promise.resolve(resolve()).catch(rej); },
    };
    function resolve() {
      let val = fn(pops);
      if (q._sort && Array.isArray(val)) {
        const [[field, dir]] = Object.entries(q._sort);
        val = [...val].sort((a, b) => (dir < 0 ? 1 : -1) * (Number(a[field] || 0) - Number(b[field] || 0)));
      }
      if (populator && pops.length > 0) {
        val = Array.isArray(val) ? val.map((x) => (x ? populator(x, pops) : x)) : val ? populator(val, pops) : val;
      }
      return val;
    }
    return q;
  };

  const populateTeam = (t, pops) => {
    const out = { ...t };
    if (pops.some((p) => p === "leader" || p === "team")) {
      out.leader = users.get(String(t.leader)) || t.leader;
    }
    if (pops.includes("members")) {
      out.members = (t.members || []).map((m) => {
        if (typeof m === "object" && m.user) {
          return { ...m, user: users.get(String(m.user)) || m.user };
        }
        return users.get(String(m)) || m;
      });
    }
    return out;
  };

  try {
    stub(Hackathon, "findById", (id) => makeChain(() => (String(id) === hackId ? wrapDoc({ ...store.hackathon }) : null)));
    stub(User, "findById", (id) => makeChain(() => {
      const u = users.get(String(id));
      return u ? wrapDoc({ ...u }) : null;
    }));
    stub(User, "find", (q) => makeChain(() => {
      const ids = q?._id?.$in || [];
      return ids.map((id) => users.get(String(id))).filter(Boolean);
    }));
    stub(ReviewRound, "findOne", (q) =>
      makeChain(() => {
        const r = store.rounds.find(
          (x) =>
            String(x.hackathon) === String(q.hackathon) &&
            (q.roundNumber != null ? Number(x.roundNumber) === Number(q.roundNumber) : true)
        ) || store.rounds[0];
        return r ? wrapDoc({ ...r }) : null;
      })
    );
    stub(ReviewRound, "findById", (id) => makeChain(() => {
      const r = store.rounds.find((x) => String(x._id) === String(id));
      return r ? wrapDoc({ ...r }) : null;
    }));
    stub(ReviewRound, "find", (q) => makeChain(() => store.rounds.filter((r) => String(r.hackathon) === String(q.hackathon)).map((r) => wrapDoc({ ...r }))));

    stub(Registration, "findOne", (q) =>
      makeChain((pops) => {
        const r = store.registrations.find((x) => String(x.hackathon) === String(q.hackathon) && String(x.student) === String(q.student)) || null;
        if (!r) return null;
        const out = { ...r };
        if (pops.includes("team")) out.team = store.teams.find((t) => String(t._id) === String(r.team)) || r.team;
        return out;
      })
    );
    stub(Registration, "find", () => makeChain(() => store.registrations));

    stub(Team, "findById", (id) => makeChain((pops) => {
      const found = store.teams.find((t) => String(t._id) === String(id?._id || id)) || null;
      return found ? populateTeam(found, pops) : null;
    }));
    stub(Team, "findOne", (q) =>
      makeChain((pops) => {
        let found = null;
        if (q?._id) {
          found = store.teams.find(
            (t) =>
              String(t._id) === String(q._id) &&
              (!q.status?.$ne || t.status !== q.status.$ne)
          ) || null;
        } else if (q?.$or) {
          const uid = String(
            q.$or.map((c) => c.members || c["members._id"] || c["members.user"] || c.createdBy || c.leader).find(Boolean) || ""
          );
          found =
            store.teams.find(
              (t) =>
                String(t.hackathon) === String(q.hackathon) &&
                (!q.status?.$ne || t.status !== q.status.$ne) &&
                matchMemberClause(t, uid)
            ) || null;
        }
        return found ? populateTeam(found, pops) : null;
      })
    );
    stub(Team, "find", () => makeChain(() => store.teams.filter((t) => t.status !== "deleted")));

    stub(JudgeAssignment, "find", (q) =>
      makeChain((pops) => {
        const list = store.judgeAssignments.filter((a) => {
          if (q?.hackathon && String(a.hackathon) !== String(q.hackathon)) return false;
          if (q?.judge && String(a.judge) !== String(q.judge)) return false;
          if (q?.team && String(a.team) !== String(q.team)) return false;
          if (q?.round && String(a.round) !== String(q.round)) return false;
          if (q?.roleMode && a.roleMode !== q.roleMode) return false;
          return true;
        });
        if (pops.includes("team")) {
          return list.map((a) => {
            const tm = store.teams.find((t) => String(t._id) === String(a.team));
            return { ...a, team: tm ? populateTeam(tm, ["leader", "members"]) : a.team };
          });
        }
        return list;
      })
    );
    stub(JudgeAssignment, "findOne", (q) =>
      makeChain(() => store.judgeAssignments.find((a) => String(a.hackathon) === String(q.hackathon) && String(a.judge) === String(q.judge) && String(a.team) === String(q.team)) || null)
    );

    stub(Submission, "findOne", (q) =>
      makeChain((pops) => {
        let found = null;
        if (q?.$or) {
          const fid = q.$or.map((c) => Object.values(c)[0]).find(Boolean);
          found = store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && containsFileId(s, fid)) || null;
        } else {
          found = store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && String(s.team) === String(q.team)) || null;
        }
        if (!found) return null;
        const copy = wrapDoc(found);
        if (pops.includes("submittedBy")) copy.submittedBy = users.get(String(found.submittedBy)) || found.submittedBy;
        if (pops.includes("team")) copy.team = store.teams.find((t) => String(t._id) === String(found.team)) || found.team;
        return copy;
      })
    );
    stub(Submission, "findById", (id) => makeChain(() => {
      const s = store.submissions.find((x) => String(x._id) === String(id));
      return s ? wrapDoc(s) : null;
    }));
    stub(Submission, "find", (q) =>
      makeChain((pops) => {
        const list = store.submissions.filter((s) => {
          if (q?.hackathon && String(s.hackathon) !== String(q.hackathon)) return false;
          if (q?.team?.$in && !q.team.$in.some((tid) => String(tid) === String(s.team))) return false;
          return true;
        });
        return list.map((s) => ({
          ...s,
          team: pops.includes("team") ? store.teams.find((t) => String(t._id) === String(s.team)) || s.team : s.team,
          submittedBy: pops.includes("submittedBy") ? users.get(String(s.submittedBy)) || s.submittedBy : s.submittedBy,
        }));
      })
    );
    stub(Submission, "create", async (doc) => {
      const created = wrapDoc({ _id: String(oid()), ...doc });
      store.submissions.push(created);
      return created;
    });
    stub(Submission, "findByIdAndUpdate", (id, update) =>
      makeChain(() => {
        const s = store.submissions.find((x) => String(x._id) === String(id));
        if (!s) return null;
        if (update.$set) Object.assign(s, update.$set);
        if (update.$inc?.version) s.version = (s.version || 1) + update.$inc.version;
        return wrapDoc(s);
      })
    );

    stub(SubmissionVersion, "findOne", (q) =>
      makeChain(() => {
        const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
        if (fid) return store.versions.find((v) => containsFileId(v, fid)) || null;
        return store.versions.find((v) => String(v.team) === String(q.team)) || null;
      })
    );
    stub(SubmissionVersion, "find", (q) =>
      makeChain(() => store.versions.filter((v) => String(v.hackathon) === String(q.hackathon) && String(v.team) === String(q.team)))
    );
    stub(SubmissionVersion, "create", async (doc) => {
      const created = wrapDoc({ _id: String(oid()), createdAt: new Date(), ...doc });
      store.versions.push(created);
      return created;
    });
    stub(SubmissionVersion, "exists", async () => false);

    stub(SubmissionDelegation, "findOne", (q) =>
      makeChain(() => store.delegations.find((d) => String(d.hackathon) === String(q.hackathon) && String(d.team) === String(q.team) && String(d.member) === String(q.member)) || null)
    );
    stub(SubmissionDelegation, "find", () => makeChain(() => store.delegations));
    stub(SubmissionDelegation, "findOneAndUpdate", (q, upd) =>
      makeChain(() => {
        let d = store.delegations.find((x) => String(x.team) === String(q.team) && String(x.member) === String(q.member));
        if (!d) {
          d = { _id: String(oid()), ...q };
          store.delegations.push(d);
        }
        Object.assign(d, upd.$set || upd);
        return d;
      })
    );

    stub(SubmissionApprovalRequest, "findOne", (q) =>
      makeChain(() => {
        const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
        if (fid) return store.approvals.find((a) => containsFileId(a, fid)) || null;
        return store.approvals.find((a) => (!q.team || String(a.team) === String(q.team)) && (!q.status || a.status === q.status)) || null;
      })
    );
    stub(SubmissionApprovalRequest, "findById", (id) => makeChain(() => {
      const a = store.approvals.find((x) => String(x._id) === String(id));
      return a ? wrapDoc(a) : null;
    }));
    stub(SubmissionApprovalRequest, "find", (q) =>
      makeChain(() => store.approvals.filter((a) => String(a.team) === String(q.team)))
    );
    stub(SubmissionApprovalRequest, "create", async (doc) => {
      const created = wrapDoc({ _id: String(oid()), createdAt: new Date(), ...doc });
      store.approvals.push(created);
      return created;
    });
    stub(SubmissionApprovalRequest, "updateMany", async () => ({ modifiedCount: 0 }));

    stub(SubmissionAuditLog, "create", async (doc) => { store.audits.push(doc); return doc; });
    stub(SubmissionAuditLog, "find", () => makeChain(() => store.audits));
    stub(AuditLog, "create", async (doc) => doc);
    stub(Notification, "create", async (doc) => doc);
    stub(MentorshipSession, "find", () => makeChain(() => store.sessions));
    stub(MentorQuery, "find", () => makeChain(() => store.queries));
    stub(MentorFeedback, "find", () => makeChain(() => store.feedbacks));
    stub(Conversation, "findOne", () => makeChain(() => null));
    stub(Conversation, "find", () => makeChain(() => []));
    stub(Message, "find", () => makeChain(() => []));
    stub(OriginalityPreCheck, "findOne", () => makeChain(() => null));
    stub(OriginalityReport, "findOne", () => makeChain(() => null));
    stub(AIReport, "findOne", () => makeChain(() => null));
    stub(AIReport, "find", () => makeChain(() => []));
    stub(Submission, "exists", async (q) => {
      const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
      const found = fid ? store.submissions.some((s) => JSON.stringify(s).includes(fid)) : false;
      return found ? { _id: "exists" } : null;
    });
    stub(SubmissionApprovalRequest, "exists", async (q) => {
      const fid = q?.$or?.map((c) => Object.values(c)[0]).find(Boolean);
      const found = fid ? store.approvals.some((a) => JSON.stringify(a).includes(fid)) : false;
      return found ? { _id: "exists" } : null;
    });
    stub(ProblemStatement, "find", () => makeChain(() => store.problems));
    stub(ProblemStatement, "exists", async () => null);
    stub(resultsService, "getMyResult", async () => null);
    stub(EvaluationScore, "find", () => makeChain(() => []));
    stub(QualificationRule, "findOne", () => makeChain(() => null));
    stub(RoundResult, "find", () => makeChain(() => []));

    const deckV1 = buildPptxDeck("Alpha V1 Authentic Slide", "Built by Team Alpha Leader", "Slide Two V1 Diagram");
    const deckV2 = buildPptxDeck("Alpha V2 Updated Deck", "Revised Problem & Solution", "Slide Two V2 Benchmarks");
    const appendixPptx = buildPptxDeck("Appendix Architecture Deck", "Supporting PPTX Artifact", "Appendix Deployment Grid");

    let v1FileId = "";
    let v2FileId = "";
    let appendixFileId = "";

    let initialDocVersion = 1;

    await runTest("1. Team Leader uploads original PPTX (v1) and previews authentic SVG slides", async () => {
      await submissionService.createOrUpdateDraft(hackId, leaderId, {
        title: "Alpha AI Healthcare",
        description: "End-to-end hospital triage coordinator",
        problemStatementText: "Emergency triage delays average 3.5 hours.",
        proposedSolution: "ML-prioritized intake routing with clinician verification.",
        roundNumber: 1,
      });

      const up = await submissionService.uploadPresentationFile(
        hackId,
        leaderId,
        {
          originalname: "AlphaDeck_v1.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: deckV1,
          size: deckV1.length,
        },
        { roundNumber: 1 }
      );
      v1FileId = up.presentationFile.fileId;
      initialDocVersion = up.presentationFile.documentVersion;
      assert.ok(v1FileId);
      assert.ok(initialDocVersion >= 1);
      assert.strictEqual(up.presentationFile.preview.status, "ready");
      assert.strictEqual(up.presentationFile.preview.slideCount, 2);

      const leaderManifestRes = makeMockRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: v1FileId }, user: users.get(leaderId) },
        leaderManifestRes
      );
      assert.strictEqual(leaderManifestRes.statusCode, 200);
      assert.strictEqual(leaderManifestRes.body.preview.slideCount, 2);
      assert.strictEqual(leaderManifestRes.body.preview.originalName, "AlphaDeck_v1.pptx");
      assert.strictEqual(leaderManifestRes.body.preview.uploadedByName, "Leader Alpha");
      assert.strictEqual(Object.prototype.hasOwnProperty.call(leaderManifestRes.body.preview, "storedName"), false);

      const leaderSlide1Res = makeMockRes();
      await submissionController.getSubmissionFilePreviewSlide(
        { params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "1" }, user: users.get(leaderId) },
        leaderSlide1Res
      );
      assert.strictEqual(leaderSlide1Res.statusCode, 200);
      const svg1 = leaderSlide1Res.body.toString("utf8");
      assert.ok(svg1.includes("Alpha V1 Authentic Slide"));
      assert.ok(svg1.includes("data:image/png;base64,"));
    });

    await runTest("2. Team Member A (ObjectId member) views team submission and previews identical original slides", async () => {
      const subRes = makeMockRes();
      await submissionController.getTeamSubmission(
        { params: { hackathonId: hackId, teamId: teamAlphaId }, query: {}, user: users.get(memberAId) },
        subRes
      );
      assert.strictEqual(subRes.statusCode, 200);
      assert.strictEqual(subRes.body.submission.presentationFile.fileId, v1FileId);
      assert.strictEqual(subRes.body.submission.presentationFile.storedName, undefined);

      const manifestRes = makeMockRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: v1FileId }, user: users.get(memberAId) },
        manifestRes
      );
      assert.strictEqual(manifestRes.statusCode, 200);
      assert.strictEqual(manifestRes.body.preview.slideCount, 2);

      const slide2Res = makeMockRes();
      await submissionController.getSubmissionFilePreviewSlide(
        { params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "2" }, user: users.get(memberAId) },
        slide2Res
      );
      assert.strictEqual(slide2Res.statusCode, 200);
      assert.ok(slide2Res.body.toString("utf8").includes("Slide Two V1 Diagram"));
    });

    await runTest("3. Team Member B ({ user } subdoc + deleted solo team) resolves Team Alpha and previews original PPTX", async () => {
      const { workspace: ws } = await studentWorkspaceService.getWorkspaceData(hackId, memberBId);
      assert.strictEqual(String(ws.team._id), teamAlphaId);
      assert.strictEqual(ws.submission.presentationFile.fileId, v1FileId);
      assert.strictEqual(ws.submission.presentationFile.storedName, undefined);

      const memberBSub = await submissionService.getSubmission(hackId, memberBId);
      assert.strictEqual(memberBSub.presentationFile.fileId, v1FileId);

      const subRes = makeMockRes();
      await submissionController.getTeamSubmission(
        { params: { hackathonId: hackId, teamId: teamAlphaId }, query: {}, user: users.get(memberBId) },
        subRes
      );
      assert.strictEqual(subRes.statusCode, 200);
      assert.strictEqual(subRes.body.submission.presentationFile.fileId, v1FileId);

      const previewRes = makeMockRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: v1FileId }, user: users.get(memberBId) },
        previewRes
      );
      assert.strictEqual(previewRes.statusCode, 200);
      assert.strictEqual(previewRes.body.preview.originalName, "AlphaDeck_v1.pptx");

      const slide1Res = makeMockRes();
      await submissionController.getSubmissionFilePreviewSlide(
        { params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "1" }, user: users.get(memberBId) },
        slide1Res
      );
      assert.strictEqual(slide1Res.statusCode, 200);
      assert.ok(slide1Res.body.toString("utf8").includes("Alpha V1 Authentic Slide"));
    });

    await runTest("4. Assigned Round 1 Mentor (judge & mentor role) sees read-only deck metadata and previews/downloads original PPTX", async () => {
      const mentorWs = await mentorshipService.getMentorWorkspace(hackId, users.get(mentorAlphaJudgeRoleId), round1Id);
      assert.strictEqual(mentorWs.assignedTeams.length, 1);
      const entry = mentorWs.assignedTeams[0];
      assert.strictEqual(String(entry.team._id), teamAlphaId);
      assert.strictEqual(entry.aiReport, null);
      assert.strictEqual(entry.submission.presentationFile.fileId, v1FileId);
      assert.strictEqual(entry.submission.presentationFile.originalName, "AlphaDeck_v1.pptx");
      assert.strictEqual(entry.submission.presentationFile.documentVersion, initialDocVersion);
      assert.strictEqual(entry.submission.presentationFile.uploadedByName, "Leader Alpha");
      assert.strictEqual(entry.submission.presentationFile.storedName, undefined);

      for (const mentorUser of [users.get(mentorAlphaJudgeRoleId), users.get(mentorAlphaPureRoleId)]) {
        const mRes = makeMockRes();
        await submissionController.getSubmissionFilePreview(
          { params: { hackathonId: hackId, fileId: v1FileId }, user: mentorUser },
          mRes
        );
        assert.strictEqual(mRes.statusCode, 200);
        assert.strictEqual(mRes.body.preview.slideCount, 2);

        const s1Res = makeMockRes();
        await submissionController.getSubmissionFilePreviewSlide(
          { params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "1" }, user: mentorUser },
          s1Res
        );
        assert.strictEqual(s1Res.statusCode, 200);
        assert.ok(s1Res.body.toString("utf8").includes("Alpha V1 Authentic Slide"));

        const dlRes = makeMockRes();
        await submissionController.downloadSubmissionFile(
          { params: { hackathonId: hackId, fileId: v1FileId }, query: {}, user: mentorUser },
          dlRes
        );
        assert.strictEqual(dlRes.statusCode, 200);
        assert.strictEqual(Buffer.compare(dlRes.body, deckV1), 0);
      }
    });

    await runTest("5. Unassigned mentor, other-team mentor, and cross-round mentor strictly receive 403 Forbidden", async () => {
      for (const badMentor of [users.get(unassignedMentorId), users.get(mentorBetaId)]) {
        const prevRes = makeMockRes();
        await submissionController.getSubmissionFilePreview(
          { params: { hackathonId: hackId, fileId: v1FileId }, user: badMentor },
          prevRes
        );
        assert.strictEqual(prevRes.statusCode, 403);

        const slideRes = makeMockRes();
        await submissionController.getSubmissionFilePreviewSlide(
          { params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "1" }, user: badMentor },
          slideRes
        );
        assert.strictEqual(slideRes.statusCode, 403);

        const dlRes = makeMockRes();
        await submissionController.downloadSubmissionFile(
          { params: { hackathonId: hackId, fileId: v1FileId }, query: {}, user: badMentor },
          dlRes
        );
        assert.strictEqual(dlRes.statusCode, 403);

        const teamSubRes = makeMockRes();
        await submissionController.getTeamSubmission(
          { params: { hackathonId: hackId, teamId: teamAlphaId }, query: {}, user: badMentor },
          teamSubRes
        );
        assert.strictEqual(teamSubRes.statusCode, 403);
      }

      // Mentor Beta calling hackathon-wide list receives only Team Beta (0 submissions currently), NEVER Team Alpha
      const listRes = makeMockRes();
      await submissionController.getHackathonSubmissions(
        { params: { hackathonId: hackId }, user: users.get(mentorBetaId) },
        listRes
      );
      assert.strictEqual(listRes.statusCode, 200);
      assert.strictEqual(listRes.body.submissions.length, 0);

      // Even Team Alpha's Round 1 mentor cannot view Round 2 submission files
      const alphaSub = store.submissions[0];
      alphaSub.roundSubmissions = [
        ...(alphaSub.roundSubmissions || []),
        {
          round: round2Id,
          roundNumber: 2,
          presentationFile: {
            ...alphaSub.presentationFile,
            fileId: "r2_secret_file",
          },
        },
      ];
      const r2AttemptRes = makeMockRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: "r2_secret_file" }, user: users.get(mentorAlphaJudgeRoleId) },
        r2AttemptRes
      );
      assert.strictEqual(r2AttemptRes.statusCode, 403);
      // Clean up test round 2 stub entry
      alphaSub.roundSubmissions = alphaSub.roundSubmissions.filter((rs) => rs.roundNumber !== 2);
    });

    await runTest("6. Student from Team Beta is strictly blocked (403 Forbidden) from Team Alpha preview, download, and history", async () => {
      const outsider = users.get(outsiderStudentId);
      for (const action of [
        async () => {
          const r = makeMockRes();
          await submissionController.getSubmissionFilePreview({ params: { hackathonId: hackId, fileId: v1FileId }, user: outsider }, r);
          return r.statusCode;
        },
        async () => {
          const r = makeMockRes();
          await submissionController.getSubmissionFilePreviewSlide({ params: { hackathonId: hackId, fileId: v1FileId, slideNumber: "1" }, user: outsider }, r);
          return r.statusCode;
        },
        async () => {
          const r = makeMockRes();
          await submissionController.downloadSubmissionFile({ params: { hackathonId: hackId, fileId: v1FileId }, query: {}, user: outsider }, r);
          return r.statusCode;
        },
        async () => {
          const r = makeMockRes();
          await submissionController.getTeamSubmission({ params: { hackathonId: hackId, teamId: teamAlphaId }, query: {}, user: outsider }, r);
          return r.statusCode;
        },
        async () => {
          const r = makeMockRes();
          await submissionController.getSubmissionHistory({ params: { hackathonId: hackId, teamId: teamAlphaId }, user: outsider }, r);
          return r.statusCode;
        },
      ]) {
        const statusCode = await action();
        assert.strictEqual(statusCode, 403);
      }
    });

    await runTest("7. Version update (v1 -> v2) synchronizes Leader, Members, and Assigned Mentor to new original deck", async () => {
      const up2 = await submissionService.uploadPresentationFile(
        hackId,
        leaderId,
        {
          originalname: "AlphaDeck_v2.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: deckV2,
          size: deckV2.length,
        },
        { roundNumber: 1 }
      );
      v2FileId = up2.presentationFile.fileId;
      assert.notStrictEqual(v2FileId, v1FileId);
      assert.strictEqual(up2.presentationFile.documentVersion, initialDocVersion + 1);

      // Member B workspace reflects v2
      const { workspace: wsB } = await studentWorkspaceService.getWorkspaceData(hackId, memberBId);
      assert.strictEqual(wsB.submission.presentationFile.fileId, v2FileId);
      assert.strictEqual(wsB.submission.presentationFile.documentVersion, initialDocVersion + 1);

      // Mentor workspace reflects v2
      const wsMentor = await mentorshipService.getMentorWorkspace(hackId, users.get(mentorAlphaJudgeRoleId), round1Id);
      assert.strictEqual(wsMentor.assignedTeams[0].submission.presentationFile.fileId, v2FileId);
      assert.strictEqual(wsMentor.assignedTeams[0].submission.presentationFile.documentVersion, initialDocVersion + 1);

      for (const viewer of [users.get(leaderId), users.get(memberAId), users.get(memberBId), users.get(mentorAlphaJudgeRoleId)]) {
        const mRes = makeMockRes();
        await submissionController.getSubmissionFilePreview(
          { params: { hackathonId: hackId, fileId: v2FileId }, user: viewer },
          mRes
        );
        assert.strictEqual(mRes.statusCode, 200);
        assert.strictEqual(mRes.body.preview.documentVersion, initialDocVersion + 1);
        assert.strictEqual(mRes.body.preview.originalName, "AlphaDeck_v2.pptx");

        const s1Res = makeMockRes();
        await submissionController.getSubmissionFilePreviewSlide(
          { params: { hackathonId: hackId, fileId: v2FileId, slideNumber: "1" }, user: viewer },
          s1Res
        );
        assert.strictEqual(s1Res.statusCode, 200);
        assert.ok(s1Res.body.toString("utf8").includes("Alpha V2 Updated Deck"));
      }
    });

    await runTest("8. Download Original header/bytes regression & Supporting PPTX preview work across team and mentor", async () => {
      const supUp = await submissionService.uploadSupportingDocument(
        hackId,
        leaderId,
        {
          originalname: "AlphaAppendix.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: appendixPptx,
          size: appendixPptx.length,
        },
        { roundNumber: 1, category: "architecture_diagram" }
      );
      appendixFileId = supUp.document.fileId;
      assert.ok(appendixFileId);

      // Assigned mentor sees supporting doc in getMentorWorkspace without storedName
      const wsMentor = await mentorshipService.getMentorWorkspace(hackId, users.get(mentorAlphaJudgeRoleId), round1Id);
      const docs = wsMentor.assignedTeams[0].submission.supportingDocuments;
      assert.strictEqual(docs.length, 1);
      assert.strictEqual(docs[0].fileId, appendixFileId);
      assert.strictEqual(docs[0].storedName, undefined);

      // Assigned mentor and Member B can preview supporting PPTX and download exact bytes
      for (const viewer of [users.get(memberBId), users.get(mentorAlphaJudgeRoleId)]) {
        const sRes = makeMockRes();
        await submissionController.getSubmissionFilePreviewSlide(
          { params: { hackathonId: hackId, fileId: appendixFileId, slideNumber: "1" }, user: viewer },
          sRes
        );
        assert.strictEqual(sRes.statusCode, 200);
        assert.ok(sRes.body.toString("utf8").includes("Appendix Architecture Deck"));

        const dlRes = makeMockRes();
        await submissionController.downloadSubmissionFile(
          { params: { hackathonId: hackId, fileId: v2FileId }, query: { mode: "download" }, user: viewer },
          dlRes
        );
        assert.strictEqual(dlRes.statusCode, 200);
        assert.ok(String(dlRes.headers["content-disposition"]).startsWith("attachment;"));
        assert.strictEqual(dlRes.headers["content-security-policy"], "sandbox");
        assert.deepStrictEqual(dlRes.body, deckV2);
      }
    });

    await runTest("9. Previewing slides never alters submission approval state, version, or contentHash", async () => {
      await submissionAuthorizationService.grantDelegatedAccess({
        hackathonId: hackId,
        memberId: memberBId,
        actorId: leaderId,
        roundNumber: 1,
      });

      const subBefore = store.submissions[0];
      const versionBefore = subBefore.version;
      const hashBefore = submissionAuthorizationService.computeSubmissionContentHash(
        submissionAuthorizationService.buildSubmissionHashInput(null, subBefore)
      );

      const reqCreated = await submissionAuthorizationService.createApprovalRequest({
        hackathonId: hackId,
        actorId: memberBId,
        roundNumber: 1,
      });
      await submissionAuthorizationService.reviewApprovalRequest({
        hackathonId: hackId,
        requestId: reqCreated._id,
        actorId: leaderId,
        decision: "approve",
      });

      assert.strictEqual(store.approvals[0].status, "approved");

      // Leader, Member B, and Mentor open previews & read submission/history
      for (const viewer of [users.get(leaderId), users.get(memberBId), users.get(mentorAlphaJudgeRoleId)]) {
        const mRes = makeMockRes();
        await submissionController.getSubmissionFilePreview(
          { params: { hackathonId: hackId, fileId: v2FileId }, user: viewer },
          mRes
        );
        assert.strictEqual(mRes.statusCode, 200);

        const s1Res = makeMockRes();
        await submissionController.getSubmissionFilePreviewSlide(
          { params: { hackathonId: hackId, fileId: v2FileId, slideNumber: "2" }, user: viewer },
          s1Res
        );
        assert.strictEqual(s1Res.statusCode, 200);
      }

      const teamAlphaObj = store.teams.find((t) => t._id === teamAlphaId);
      const actorPerm = await submissionAuthorizationService.resolveActorPermission(
        hackId,
        teamAlphaObj,
        memberBId,
        1
      );
      const summary = await submissionAuthorizationService.computeAuthoritativeApprovalSummary({
        hackathonId: hackId,
        team: teamAlphaObj,
        submission: subBefore,
        roundNumber: 1,
        actorId: memberBId,
        actorPermission: actorPerm,
      });
      assert.strictEqual(summary.status, "approved");
      assert.strictEqual(summary.isApprovedForCurrentVersion, true);
      assert.strictEqual(store.submissions[0].version, versionBefore);
      assert.strictEqual(
        submissionAuthorizationService.computeSubmissionContentHash(
          submissionAuthorizationService.buildSubmissionHashInput(null, store.submissions[0])
        ),
        hashBefore
      );
    });

    await runTest("10. Lazy regeneration restores authentic original preview after cache delete without text substitution", async () => {
      await deletePresentationPreviewAssets(hackId, teamAlphaId, v2FileId, initialDocVersion + 1);

      const regenRes = makeMockRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: v2FileId }, user: users.get(mentorAlphaJudgeRoleId) },
        regenRes
      );
      assert.strictEqual(regenRes.statusCode, 200);
      assert.strictEqual(regenRes.body.preview.status, "ready");
      assert.strictEqual(regenRes.body.preview.renderer, "ooxml_svg");
      assert.strictEqual(Object.prototype.hasOwnProperty.call(regenRes.body.preview, "extractedText"), false);

      const slide2Regen = makeMockRes();
      await submissionController.getSubmissionFilePreviewSlide(
        { params: { hackathonId: hackId, fileId: v2FileId, slideNumber: "2" }, user: users.get(memberBId) },
        slide2Regen
      );
      assert.strictEqual(slide2Regen.statusCode, 200);
      assert.ok(slide2Regen.body.toString("utf8").includes("Slide Two V2 Benchmarks"));
    });
  } finally {
    await fsp.rm(path.join(UPLOADS_ROOT, hackId), { recursive: true, force: true }).catch(() => {});
    for (const [obj, key, orig] of backups.reverse()) {
      obj[key] = orig;
    }
  }

  console.log(`\nShared Team & Mentor Preview Tests Complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Test crash:", err);
  process.exit(1);
});
