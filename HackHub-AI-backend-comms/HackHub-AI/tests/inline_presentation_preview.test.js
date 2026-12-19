// =========================================================================
// HACKHUB — INLINE POWERPOINT PREVIEW & RENDERER TEST SUITE
// =========================================================================
// Tests:
//  1. Pure-Node OOXML PPTX renderer (multi-slide, theme, gradients, embedded PNG,
//     table, chart, speaker notes, XSS-free SVG output)
//  2. Upload generates separate preview assets without altering original bytes
//     or AI-extracted text
//  3. Teammate preview access + cross-team 403 authorization enforcement
//  4. Zero leak of `storedName`, server path, or `extractedText` in preview manifest
//  5. Replacement (v1 -> v2) synchronizes preview & version while Download Original
//     always returns exact original bytes
//  6. Lazy regeneration if preview cache folder is cleared
//  7. Native PDF preview, honest unsupported legacy `.ppt`, corrupted `.pptx` fallback
//  8. Optional supporting `.pptx` inline preview & invalid slide/path rejection
// =========================================================================

const assert = require("assert");
const crypto = require("crypto");
const zlib = require("zlib");
const fsp = require("fs").promises;
const path = require("path");
const mongoose = require("mongoose");

const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Registration = require("../models/Registration");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const Submission = require("../models/Submission");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const Notification = require("../models/Notification");

const submissionController = require("../controllers/submissionController");
const submissionService = require("../services/submissionService");
const { renderPptxToSvgSlides } = require("../utils/presentationPreviewRenderer");
const {
  UPLOADS_ROOT,
  deleteStoredFileIfExists,
  deletePresentationPreviewAssets,
} = require("../utils/submissionFileStorage");

const oid = () => new mongoose.Types.ObjectId().toString();

// Minimal CRC32 table for valid Central Directory ZIP creation
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipWithCentralDirectory(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const e of entries) {
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data), "utf8");
    const nameBuf = Buffer.from(e.name, "utf8");
    const comp = zlib.deflateRawSync(data);
    const crc = crc32(data);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt16LE(0, 10);
    lfh.writeUInt16LE(0, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(comp.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    localParts.push(lfh, nameBuf, comp);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt16LE(0, 12);
    cdh.writeUInt16LE(0, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(comp.length, 20);
    cdh.writeUInt32LE(data.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE(0, 38);
    cdh.writeUInt32LE(offset, 42);
    centralParts.push(cdh, nameBuf);

    offset += lfh.length + nameBuf.length + comp.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

// Valid 1x1 orange PNG pixel
const TINY_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8AARgMBg6gQ8pUAAAAASUVORK5CYII=",
  "base64"
);

function buildRichThreeSlidePptx() {
  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
    <p:sldId id="258" r:id="rId3"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>
</p:presentation>`;

  const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`;

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="HackHubTheme">
  <a:themeElements>
    <a:clrScheme name="HackHubColors">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="EFF6FF"/></a:lt2>
      <a:accent1><a:srgbClr val="FF6534"/></a:accent1>
      <a:accent2><a:srgbClr val="2563EB"/></a:accent2>
      <a:accent3><a:srgbClr val="10B981"/></a:accent3>
    </a:clrScheme>
  </a:themeElements>
</a:theme>`;

  const slide1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:gradFill>
          <a:gsLst>
            <a:gs pos="0"><a:srgbClr val="EFF6FF"/></a:gs>
            <a:gs pos="100000"><a:srgbClr val="DBEAFE"/></a:gs>
          </a:gsLst>
          <a:lin ang="2700000"/>
        </a:gradFill>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Hero"/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="914400" y="914400"/><a:ext cx="10363200" cy="1828800"/></a:xfrm>
          <a:prstGeom prst="roundRect"/>
          <a:solidFill><a:schemeClr val="accent1"/></a:solidFill>
        </p:spPr>
        <p:txBody>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>HackHub Slide 1 Title</a:t></a:r></a:p>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2000"><a:srgbClr val="FFF7ED"/></a:rPr><a:t>Inline PPTX Rendering Works</a:t></a:r></a:p>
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
        <p:nvSpPr><p:cNvPr id="2" name="Title2"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="10000000" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody><a:p><a:r><a:rPr sz="2800" b="1"/><a:t>System Architecture Matrix</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:graphicFrame>
        <p:xfrm><a:off x="685800" y="1600200"/><a:ext cx="10058400" cy="3200400"/></p:xfrm>
        <a:graphic><a:graphicData>
          <a:tbl>
            <a:tblGrid><a:gridCol w="5000000"/><a:gridCol w="5000000"/></a:tblGrid>
            <a:tr h="1000000">
              <a:tc><a:txBody><a:p><a:r><a:t>Component</a:t></a:r></a:p></a:txBody></a:tc>
              <a:tc><a:txBody><a:p><a:r><a:t>Purpose</a:t></a:r></a:p></a:txBody></a:tc>
            </a:tr>
            <a:tr h="1000000">
              <a:tc><a:txBody><a:p><a:r><a:t>Preview Engine</a:t></a:r></a:p></a:txBody></a:tc>
              <a:tc><a:txBody><a:p><a:r><a:t>Zero-Download Slides</a:t></a:r></a:p></a:txBody></a:tc>
            </a:tr>
          </a:tbl>
        </a:graphicData></a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`;

  const slide3Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title3"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="685800" y="457200"/><a:ext cx="10000000" cy="914400"/></a:xfrm></p:spPr>
        <p:txBody><a:p><a:r><a:rPr sz="2800" b="1"/><a:t>Adoption Metrics</a:t></a:r></a:p></p:txBody>
      </p:sp>
      <p:graphicFrame>
        <p:xfrm><a:off x="1143000" y="1600200"/><a:ext cx="9906000" cy="4343400"/></p:xfrm>
        <a:graphic><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart1"/></a:graphicData></a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`;

  const slide3Rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
  <Relationship Id="rIdNotes1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/>
</Relationships>`;

  const chart1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>Team Adoption</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:ser>
          <c:tx><c:v>Active Teams</c:v></c:tx>
          <c:cat><c:strRef><c:strCache>
            <c:pt idx="0"><c:v>Week 1</c:v></c:pt>
            <c:pt idx="1"><c:v>Week 2</c:v></c:pt>
          </c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache>
            <c:pt idx="0"><c:v>42</c:v></c:pt>
            <c:pt idx="1"><c:v>88</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:barChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;

  const notes1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Present key benchmark growth carefully.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:notes>`;

  return buildZipWithCentralDirectory([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "ppt/presentation.xml", data: presentationXml },
    { name: "ppt/_rels/presentation.xml.rels", data: presRels },
    { name: "ppt/theme/theme1.xml", data: themeXml },
    { name: "ppt/slides/slide1.xml", data: slide1Xml },
    { name: "ppt/slides/_rels/slide1.xml.rels", data: slide1Rels },
    { name: "ppt/media/logo.png", data: TINY_PNG_BUFFER },
    { name: "ppt/slides/slide2.xml", data: slide2Xml },
    { name: "ppt/slides/slide3.xml", data: slide3Xml },
    { name: "ppt/slides/_rels/slide3.xml.rels", data: slide3Rels },
    { name: "ppt/charts/chart1.xml", data: chart1Xml },
    { name: "ppt/notesSlides/notesSlide1.xml", data: notes1Xml },
  ]);
}

function buildTwoSlideReplacementPptx() {
  const presentationXml = `<?xml version="1.0" encoding="UTF-8"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
    <p:sldId id="256" r:id="rId1"/>
    <p:sldId id="257" r:id="rId2"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`;
  const presRels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
</Relationships>`;
  const makeSlide = (title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:cNvPr id="2" name="T"/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="685800" y="685800"/><a:ext cx="10000000" cy="914400"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:rPr sz="3000" b="1"/><a:t>${title}</a:t></a:r></a:p></p:txBody>
    </p:sp>
    <p:sp><p:nvSpPr><p:cNvPr id="3" name="B"/></p:nvSpPr>
      <p:spPr><a:xfrm><a:off x="685800" y="2000000"/><a:ext cx="10000000" cy="2000000"/></a:xfrm></p:spPr>
      <p:txBody><a:p><a:r><a:rPr sz="2000"/><a:t>${body}</a:t></a:r></a:p></p:txBody>
    </p:sp>
  </p:spTree></p:cSld>
</p:sld>`;

  return buildZipWithCentralDirectory([
    { name: "[Content_Types].xml", data: "<Types/>" },
    { name: "ppt/presentation.xml", data: presentationXml },
    { name: "ppt/_rels/presentation.xml.rels", data: presRels },
    { name: "ppt/slides/slide1.xml", data: makeSlide("Updated V2 Slide 1", "Replaced Deck Content") },
    { name: "ppt/slides/slide2.xml", data: makeSlide("Updated V2 Slide 2", "Second Slide of V2") },
  ]);
}

function buildMinimalPdfBuffer(text = "HackHub PDF Test") {
  const streamBody = Buffer.from(`BT /F1 12 Tf 72 720 Td (${text}) Tj ET`, "latin1");
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Length ", "latin1"),
    Buffer.from(String(streamBody.length), "latin1"),
    Buffer.from(" >>\nstream\n", "latin1"),
    streamBody,
    Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
  ]);
}

function buildLegacyPptMagicBuffer() {
  // OLE2 Compound Binary File signature D0 CF 11 E0 A1 B1 1A E1
  const header = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const body = Buffer.from("Legacy binary PowerPoint 97-2003 payload", "utf8");
  return Buffer.concat([header, Buffer.alloc(64, 0), body]);
}

let passed = 0;
let failed = 0;
async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(err);
    failed += 1;
  }
}

async function main() {
  console.log("Running Inline PowerPoint Preview & Renderer Tests...\n");

  const backups = [];
  const stub = (obj, method, fn) => {
    backups.push([obj, method, obj[method]]);
    obj[method] = fn;
  };

  const hackId = oid();
  const roundId = oid();
  const teamAId = oid();
  const teamBId = oid();
  const memberAId = oid();
  const memberBId = oid();
  const outsiderId = oid();
  const trackFiles = [];
  const trackPreviews = [];

  const store = {
    hackathon: {
      _id: hackId,
      title: "Preview Verification Hack",
      status: "ongoing",
      lifecycleStage: "evaluation",
      teamsFormed: true,
      submissionStatus: "open",
      submissionConfig: {
        maxTitleLength: 120,
        maxFileSizeMb: 25,
        allowedFileTypes: ["ppt", "pptx", "pdf"],
      },
      async save() { return this; },
    },
    round: {
      _id: roundId,
      hackathon: hackId,
      roundNumber: 1,
      title: "Round 1",
      status: "active",
      submissionStatus: "open",
      startAt: new Date(Date.now() - 3600000),
      endAt: new Date(Date.now() + 7200000),
      deadline: new Date(Date.now() + 7200000),
      manualStartOverride: true,
      manualClosedOverride: false,
      resubmissionPolicy: { allowResubmission: true, maxAttempts: 3 },
    },
    users: new Map([
      [memberAId, { _id: memberAId, name: "Member A", email: "a@test.com", role: "student", githubVerified: true, githubUsername: "mema" }],
      [memberBId, { _id: memberBId, name: "Member B", email: "b@test.com", role: "student", githubVerified: true, githubUsername: "memb" }],
      [outsiderId, { _id: outsiderId, name: "Outsider C", email: "c@test.com", role: "student", githubVerified: true, githubUsername: "memc" }],
    ]),
    teams: new Map([
      [teamAId, {
        _id: teamAId,
        hackathon: hackId,
        teamNumber: 1,
        teamName: "Team A",
        leader: memberAId,
        createdBy: memberAId,
        members: [memberAId, memberBId],
        status: "active",
        isFinalized: true,
        currentQualifiedRound: 1,
        roundStatus: [],
      }],
      [teamBId, {
        _id: teamBId,
        hackathon: hackId,
        teamNumber: 2,
        teamName: "Team B",
        leader: outsiderId,
        createdBy: outsiderId,
        members: [outsiderId],
        status: "active",
        isFinalized: true,
        currentQualifiedRound: 1,
        roundStatus: [],
      }],
    ]),
    submissions: [],
    versions: [],
    approvals: [],
    audits: [],
  };

  const wrapDoc = (obj) => ({
    ...obj,
    toObject() {
      const c = { ...this };
      delete c.toObject;
      delete c.save;
      return c;
    },
    async save() { return this; },
  });

  const wrapChain = (fn) => {
    const q = {
      select() { return q; },
      populate() { return q; },
      sort() { return q; },
      limit() { return q; },
      lean() { return Promise.resolve(fn()); },
      then(res, rej) { return Promise.resolve(fn()).then(res, rej); },
      catch(rej) { return Promise.resolve(fn()).catch(rej); },
    };
    return q;
  };

  const containsFileId = (doc, fid) => {
    if (!doc || !fid) return false;
    if (doc.presentationFile?.fileId === fid) return true;
    if ((doc.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if (doc.snapshot?.presentationFile?.fileId === fid) return true;
    if ((doc.snapshot?.supportingDocuments || []).some((d) => d.fileId === fid)) return true;
    if ((doc.roundSubmissions || []).some((rs) => rs.presentationFile?.fileId === fid || (rs.supportingDocuments || []).some((d) => d.fileId === fid))) return true;
    return false;
  };

  try {
    stub(Hackathon, "findById", (id) => wrapChain(() => (String(id) === hackId ? store.hackathon : null)));
    stub(User, "findById", (id) => wrapChain(() => store.users.get(String(id)) || null));
    stub(ReviewRound, "findOne", () => wrapChain(() => store.round));
    stub(ReviewRound, "findById", () => wrapChain(() => store.round));
    stub(Registration, "findOne", (q) => {
      const uid = String(q.student);
      const tId = uid === outsiderId ? teamBId : teamAId;
      return wrapChain(() => ({ _id: `reg_${uid}`, student: uid, hackathon: hackId, status: "registered", team: { _id: tId } }));
    });
    stub(Team, "findById", (id) => wrapChain(() => store.teams.get(String(id?._id || id)) || null));
    stub(Team, "findOne", (q) => {
      if (q?._id) return wrapChain(() => store.teams.get(String(q._id)) || null);
      const userClause = (q?.$or || []).map((c) => c.members || c.leader || c.createdBy).find(Boolean);
      const tId = String(userClause) === outsiderId ? teamBId : teamAId;
      return wrapChain(() => store.teams.get(tId));
    });

    stub(Submission, "findOne", (q) =>
      wrapChain(() => {
        if (q?.$or) {
          const fid = q.$or.map((c) => Object.values(c)[0]).find(Boolean);
          return store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && containsFileId(s, fid)) || null;
        }
        return store.submissions.find((s) => String(s.hackathon) === String(q.hackathon) && String(s.team) === String(q.team)) || null;
      })
    );
    stub(Submission, "findById", (id) => wrapChain(() => store.submissions.find((s) => String(s._id) === String(id)) || null));
    stub(Submission, "exists", async (q) => {
      const refs = (q?.$or || []).map((c) => Object.values(c)[0]).filter(Boolean);
      const hit = store.submissions.find((s) => {
        if (q.hackathon && String(s.hackathon) !== String(q.hackathon)) return false;
        if (q.team && String(s.team) !== String(q.team)) return false;
        const vals = [
          s.presentationFile?.storedName,
          s.presentationFile?.storageKey,
          ...(s.supportingDocuments || []).flatMap((d) => [d?.storedName, d?.storageKey]),
          ...(s.roundSubmissions || []).flatMap((rs) => [
            rs.presentationFile?.storedName,
            rs.presentationFile?.storageKey,
            ...(rs.supportingDocuments || []).flatMap((d) => [d?.storedName, d?.storageKey]),
          ]),
        ].filter(Boolean);
        return refs.some((r) => vals.includes(r));
      });
      return hit ? { _id: hit._id } : false;
    });
    stub(Submission, "create", async (doc) => {
      const created = wrapDoc({ _id: oid(), ...doc });
      if (created.presentationFile?.storedName) trackFiles.push([created.team, created.presentationFile.storedName]);
      if (created.presentationFile?.fileId) trackPreviews.push([created.team, created.presentationFile.fileId, created.presentationFile.documentVersion || 1]);
      for (const sd of created.supportingDocuments || []) {
        trackFiles.push([created.team, sd.storedName]);
        trackPreviews.push([created.team, sd.fileId, sd.documentVersion || 1]);
      }
      store.submissions.push(created);
      return created;
    });
    stub(Submission, "findByIdAndUpdate", (id, update) =>
      wrapChain(() => {
        const s = store.submissions.find((x) => String(x._id) === String(id));
        if (!s) return null;
        if (update.$set) Object.assign(s, update.$set);
        if (update.$inc) {
          for (const [k, v] of Object.entries(update.$inc)) s[k] = (s[k] || 0) + v;
        }
        if (s.presentationFile?.storedName) trackFiles.push([s.team, s.presentationFile.storedName]);
        if (s.presentationFile?.fileId) trackPreviews.push([s.team, s.presentationFile.fileId, s.presentationFile.documentVersion || 1]);
        for (const sd of s.supportingDocuments || []) {
          trackFiles.push([s.team, sd.storedName]);
          trackPreviews.push([s.team, sd.fileId, sd.documentVersion || 1]);
        }
        return s;
      })
    );

    stub(SubmissionVersion, "findOne", (q) =>
      wrapChain(() => {
        const fid = (q?.$or || []).map((c) => Object.values(c)[0]).find(Boolean);
        return store.versions.find((v) => String(v.hackathon) === String(q.hackathon) && containsFileId(v, fid)) || null;
      })
    );
    stub(SubmissionVersion, "exists", async () => null);
    stub(SubmissionVersion, "countDocuments", async () => store.versions.length);
    stub(SubmissionVersion, "create", async (doc) => {
      const created = { _id: oid(), ...doc };
      store.versions.push(created);
      return created;
    });

    stub(SubmissionDelegation, "findOne", () => wrapChain(() => null));
    stub(SubmissionDelegation, "find", () => wrapChain(() => []));
    stub(SubmissionApprovalRequest, "findOne", () => wrapChain(() => null));
    stub(SubmissionApprovalRequest, "find", () => wrapChain(() => []));
    stub(SubmissionApprovalRequest, "exists", async () => null);
    stub(SubmissionApprovalRequest, "updateMany", async () => ({ modifiedCount: 0 }));
    stub(SubmissionAuditLog, "create", async (d) => { store.audits.push(d); return d; });
    stub(Notification, "insertMany", async () => []);

    const richPptx = buildRichThreeSlidePptx();
    const v2Pptx = buildTwoSlideReplacementPptx();
    let v1FileId = "";
    let v2FileId = "";

    await runTest("1. Pure-Node renderer turns rich 3-slide PPTX (gradient, image, table, chart, notes) into crisp SVGs", async () => {
      const result = await renderPptxToSvgSlides(richPptx);
      assert.strictEqual(result.slides.length, 3);
      assert.strictEqual(result.width, 960);
      assert.strictEqual(result.height, 540);

      const s1 = result.slides[0].buffer.toString("utf8");
      const s2 = result.slides[1].buffer.toString("utf8");
      const s3 = result.slides[2].buffer.toString("utf8");

      assert.ok(s1.includes("<svg "));
      assert.ok(s1.includes("HackHub Slide 1 Title"));
      assert.ok(s1.includes("Inline PPTX Rendering Works"));
      assert.ok(s1.includes("linearGradient"));
      assert.ok(s1.includes("data:image/png;base64,"));
      assert.ok(!s1.toLowerCase().includes("<script"));

      assert.ok(s2.includes("System Architecture Matrix"));
      assert.ok(s2.includes("Preview Engine"));
      assert.ok(s2.includes("Zero-Download Slides"));

      assert.ok(s3.includes("Adoption Metrics"));
      assert.ok(s3.includes("Team Adoption"));
      assert.ok(s3.includes("Week 1"));
      assert.strictEqual(result.slides[2].hasNotes, true);
    });

    await runTest("2. Upload generates separate preview assets while preserving exact original PPTX and Download Original", async () => {
      const uploadRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "PitchDeck_V1.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: richPptx,
          size: richPptx.length,
        },
        { roundNumber: 1, title: "Preview Idea" }
      );
      v1FileId = uploadRes.presentationFile.fileId;
      assert.ok(v1FileId);
      assert.strictEqual(uploadRes.presentationFile.preview.status, "ready");
      assert.strictEqual(uploadRes.presentationFile.preview.slideCount, 3);
      assert.ok(uploadRes.presentationFile.extraction.extractedText.includes("HackHub Slide 1 Title"));

      // Download Original stays exact byte-for-byte match
      const downloaded = await submissionService.getAuthorizedSubmissionFile(hackId, v1FileId, {
        _id: memberBId,
        role: "student",
      });
      assert.deepStrictEqual(downloaded.buffer, richPptx);
      assert.strictEqual(downloaded.originalName, "PitchDeck_V1.pptx");
    });

    await runTest("3. Authorized teammate fetches preview manifest + all 3 SVG slides without leaking storedName or extractedText", async () => {
      const manifest = await submissionService.getSubmissionFilePreviewManifest(hackId, v1FileId, {
        _id: memberBId,
        role: "student",
      });

      assert.strictEqual(manifest.fileId, v1FileId);
      assert.strictEqual(manifest.originalName, "PitchDeck_V1.pptx");
      assert.strictEqual(manifest.fileType, "pptx");
      assert.strictEqual(manifest.sizeBytes, richPptx.length);
      assert.strictEqual(manifest.documentVersion, 1);
      assert.strictEqual(manifest.uploadedByName, "Member A");
      assert.ok(manifest.uploadedAt);
      assert.strictEqual(manifest.status, "ready");
      assert.strictEqual(manifest.format, "svg_slides");
      assert.strictEqual(manifest.slideCount, 3);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(manifest, "storedName"), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(manifest, "extractedText"), false);

      for (let i = 1; i <= 3; i++) {
        const slideAsset = await submissionService.getSubmissionFilePreviewSlide(
          hackId,
          v1FileId,
          i,
          { _id: memberBId, role: "student" }
        );
        assert.strictEqual(slideAsset.mimeType, "image/svg+xml; charset=utf-8");
        const svgText = slideAsset.buffer.toString("utf8");
        assert.ok(svgText.includes("<svg "));
      }
    });

    await runTest("4. Cross-team student strictly blocked (403 Forbidden) and invalid slide numbers rejected", async () => {
      await assert.rejects(
        () => submissionService.getSubmissionFilePreviewManifest(hackId, v1FileId, { _id: outsiderId, role: "student" }),
        (err) => err.statusCode === 403
      );
      await assert.rejects(
        () => submissionService.getSubmissionFilePreviewSlide(hackId, v1FileId, 1, { _id: outsiderId, role: "student" }),
        (err) => err.statusCode === 403
      );
      await assert.rejects(
        () => submissionService.getSubmissionFilePreviewSlide(hackId, v1FileId, 0, { _id: memberAId, role: "student" }),
        (err) => err.statusCode === 400
      );
      await assert.rejects(
        () => submissionService.getSubmissionFilePreviewSlide(hackId, v1FileId, 99, { _id: memberAId, role: "student" }),
        (err) => err.statusCode === 404
      );
      await assert.rejects(
        () => submissionService.getSubmissionFilePreviewSlide(hackId, v1FileId, "../1", { _id: memberAId, role: "student" }),
        (err) => err.statusCode === 400
      );
    });

    await runTest("5. Replacing presentation (v1 -> v2) updates preview slides & version and preserves Download Original", async () => {
      const replaceRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "PitchDeck_V2.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: v2Pptx,
          size: v2Pptx.length,
        },
        { roundNumber: 1 }
      );
      v2FileId = replaceRes.presentationFile.fileId;
      assert.notStrictEqual(v2FileId, v1FileId);
      assert.strictEqual(replaceRes.presentationFile.documentVersion, 2);

      const manifestV2 = await submissionService.getSubmissionFilePreviewManifest(hackId, v2FileId, {
        _id: memberBId,
        role: "student",
      });
      assert.strictEqual(manifestV2.documentVersion, 2);
      assert.strictEqual(manifestV2.slideCount, 2);
      assert.strictEqual(manifestV2.originalName, "PitchDeck_V2.pptx");

      const slide2 = await submissionService.getSubmissionFilePreviewSlide(hackId, v2FileId, 2, {
        _id: memberBId,
        role: "student",
      });
      assert.ok(slide2.buffer.toString("utf8").includes("Updated V2 Slide 2"));

      const downloadedV2 = await submissionService.getAuthorizedSubmissionFile(hackId, v2FileId, {
        _id: memberBId,
        role: "student",
      });
      assert.deepStrictEqual(downloadedV2.buffer, v2Pptx);
    });

    await runTest("6. Lazy regeneration restores preview assets from authentic original file if preview cache deleted", async () => {
      await deletePresentationPreviewAssets(hackId, teamAId, v2FileId, 2);
      const manifestAfterDelete = await submissionService.getSubmissionFilePreviewManifest(
        hackId,
        v2FileId,
        { _id: memberAId, role: "student" }
      );
      assert.strictEqual(manifestAfterDelete.status, "ready");
      assert.strictEqual(manifestAfterDelete.slideCount, 2);

      const slide1AfterRegen = await submissionService.getSubmissionFilePreviewSlide(
        hackId,
        v2FileId,
        1,
        { _id: memberAId, role: "student" }
      );
      assert.ok(slide1AfterRegen.buffer.toString("utf8").includes("Updated V2 Slide 1"));
    });

    await runTest("7. Optional supporting PPTX document also gets inline slide preview", async () => {
      const supRes = await submissionService.uploadSupportingDocument(
        hackId,
        memberAId,
        {
          originalname: "AppendixDeck.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: richPptx,
          size: richPptx.length,
        },
        { roundNumber: 1, category: "architecture_diagram" }
      );
      const supFileId = supRes.document.fileId;
      assert.strictEqual(supRes.document.fileType, "pptx");

      const supManifest = await submissionService.getSubmissionFilePreviewManifest(hackId, supFileId, {
        _id: memberBId,
        role: "student",
      });
      assert.strictEqual(supManifest.status, "ready");
      assert.strictEqual(supManifest.slideCount, 3);
      const supSlide = await submissionService.getSubmissionFilePreviewSlide(hackId, supFileId, 2, {
        _id: memberBId,
        role: "student",
      });
      assert.ok(supSlide.buffer.toString("utf8").includes("System Architecture Matrix"));
    });

    await runTest("8. Legacy binary .ppt reports unsupported_format cleanly without breaking Download Original, and PDF works cleanly", async () => {
      const legacyBuf = buildLegacyPptMagicBuffer();
      const pptRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "LegacyDeck.ppt",
          mimetype: "application/vnd.ms-powerpoint",
          buffer: legacyBuf,
          size: legacyBuf.length,
        },
        { roundNumber: 1 }
      );
      const pptManifest = await submissionService.getSubmissionFilePreviewManifest(
        hackId,
        pptRes.presentationFile.fileId,
        { _id: memberAId, role: "student" }
      );
      assert.strictEqual(pptManifest.status, "unsupported_format");
      assert.ok(pptManifest.errorMessage.includes(".ppt"));
      const pptDownload = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        pptRes.presentationFile.fileId,
        { _id: memberBId, role: "student" }
      );
      assert.deepStrictEqual(pptDownload.buffer, legacyBuf);

      const pdfBuf = buildMinimalPdfBuffer("HackHub PDF Preview Test");
      const pdfRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "FinalDeck.pdf",
          mimetype: "application/pdf",
          buffer: pdfBuf,
          size: pdfBuf.length,
        },
        { roundNumber: 1 }
      );
      const pdfManifest = await submissionService.getSubmissionFilePreviewManifest(
        hackId,
        pdfRes.presentationFile.fileId,
        { _id: memberBId, role: "student" }
      );
      assert.strictEqual(pdfManifest.status, "ready");
      assert.strictEqual(pdfManifest.format, "pdf");
      const pdfSlide = await submissionService.getSubmissionFilePreviewSlide(
        hackId,
        pdfRes.presentationFile.fileId,
        1,
        { _id: memberBId, role: "student" }
      );
      assert.strictEqual(pdfSlide.mimeType, "application/pdf");
      assert.deepStrictEqual(pdfSlide.buffer, pdfBuf);
    });

    await runTest("9. Corrupted PPTX fails gracefully in preview while original file remains intact & downloadable", async () => {
      // Genuine PPTX container markers ([Content_Types].xml + ppt/) with no valid slides / broken deck content
      const brokenZip = buildZipWithCentralDirectory([
        { name: "[Content_Types].xml", data: "<Types/>" },
        { name: "ppt/presentation.xml", data: "<corrupt" },
      ]);
      const brokenRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "CorruptDeck.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: brokenZip,
          size: brokenZip.length,
        },
        { roundNumber: 1 }
      );
      const manifest = await submissionService.getSubmissionFilePreviewManifest(
        hackId,
        brokenRes.presentationFile.fileId,
        { _id: memberAId, role: "student" }
      );
      assert.strictEqual(manifest.status, "failed");
      assert.ok(manifest.errorMessage.length > 0);

      const downloadedBroken = await submissionService.getAuthorizedSubmissionFile(
        hackId,
        brokenRes.presentationFile.fileId,
        { _id: memberBId, role: "student" }
      );
      assert.deepStrictEqual(downloadedBroken.buffer, brokenZip);
    });

    await runTest("10. Controllers enforce HTTP headers/CSP for preview slides while leaving Download Original untouched", async () => {
      const targetRes = await submissionService.uploadPresentationFile(
        hackId,
        memberAId,
        {
          originalname: "HeaderCheckDeck.pptx",
          mimetype: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          buffer: richPptx,
          size: richPptx.length,
        },
        { roundNumber: 1 }
      );
      const fid = targetRes.presentationFile.fileId;

      const makeRes = () => {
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
        res.status = (code) => { res.statusCode = code; return res; };
        res.json = (payload) => { res.body = payload; return res; };
        res.send = (payload) => { res.body = payload; return res; };
        res.on("finish", () => {
          if (res.body === null && chunks.length > 0) {
            res.body = Buffer.concat(chunks);
          }
        });
        return res;
      };

      // Manifest controller
      const manifestRes = makeRes();
      await submissionController.getSubmissionFilePreview(
        { params: { hackathonId: hackId, fileId: fid }, user: { _id: memberBId, role: "student" } },
        manifestRes
      );
      assert.strictEqual(manifestRes.statusCode, 200);
      assert.strictEqual(manifestRes.body.success, true);
      assert.strictEqual(manifestRes.body.preview.slideCount, 3);
      assert.strictEqual(manifestRes.headers["cache-control"], "private, no-store, max-age=0");

      // Slide SVG controller
      const slideRes = makeRes();
      await submissionController.getSubmissionFilePreviewSlide(
        { params: { hackathonId: hackId, fileId: fid, slideNumber: "1" }, user: { _id: memberBId, role: "student" } },
        slideRes
      );
      assert.strictEqual(slideRes.statusCode, 200);
      assert.strictEqual(slideRes.headers["content-type"], "image/svg+xml; charset=utf-8");
      assert.strictEqual(slideRes.headers["x-content-type-options"], "nosniff");
      assert.strictEqual(
        slideRes.headers["content-security-policy"],
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:;"
      );
      assert.ok(Buffer.isBuffer(slideRes.body));
      assert.ok(slideRes.body.toString("utf8").includes("HackHub Slide 1 Title"));

      // Download Original controller stays untouched & returns exact original PPTX attachment
      const dlRes = makeRes();
      await submissionController.downloadSubmissionFile(
        { params: { hackathonId: hackId, fileId: fid }, query: {}, user: { _id: memberBId, role: "student" } },
        dlRes
      );
      assert.strictEqual(dlRes.statusCode, 200);
      assert.ok(String(dlRes.headers["content-disposition"]).startsWith("attachment;"));
      assert.strictEqual(dlRes.headers["content-security-policy"], "sandbox");
      assert.deepStrictEqual(dlRes.body, richPptx);
    });
  } finally {
    for (const [obj, method, orig] of backups.reverse()) obj[method] = orig;
    for (const [tId, sName] of trackFiles) {
      await deleteStoredFileIfExists(hackId, tId, sName).catch(() => {});
    }
    for (const [tId, fId, ver] of trackPreviews) {
      await deletePresentationPreviewAssets(hackId, tId, fId, ver).catch(() => {});
    }
    await fsp.rm(path.join(UPLOADS_ROOT, hackId), { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nInline Presentation Preview Tests Complete: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
