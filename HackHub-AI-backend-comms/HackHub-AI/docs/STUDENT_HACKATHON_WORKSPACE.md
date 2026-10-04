# Student Hackathon Workspace

See full documentation at [STUDENT_HACKATHON_WORKSPACE.md](../../docs/STUDENT_HACKATHON_WORKSPACE.md).

## Quick Summary
- Mounted routes: `GET /api/student-workspace/:hackathonId` and `POST /api/student-workspace/:hackathonId/assistant`
- Service: `services/studentWorkspaceService.js`
- Controller: `controllers/studentWorkspaceController.js`
- Routes: `routes/studentWorkspaceRoutes.js`
- Authorization: Requires authenticated student registered in the specified hackathon.
