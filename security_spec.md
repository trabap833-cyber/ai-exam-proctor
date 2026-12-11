# Security Specification & Payload-First Verification

## 1. Data Invariants
1. **Identity Integrity**: A user document `/users/{uid}` and submission `/submissions/{submissionId}` must always bind `uid` / `studentUid` to `request.auth.uid` on creation, and `studentUid` is immutable after creation.
2. **Privilege Isolation**: Users cannot self-assign `role: 'admin'` or `role: 'teacher'` on registration; only verified bootstrap admin (`trabap833@gmail.com`) or existing `/admins/{uid}` can grant `/admins/{uid}` or `/teachers/{uid}` roles.
3. **Result Tampering Prevention**: Students can read their own submissions but cannot modify marks, AI risk scores, status, or reviewer notes. Only verified Teachers or Admins can update grading/review fields.
4. **Strict Payload Boundaries**: Every string field enforces exact `.size()` limits matching `firebase-blueprint.json`; every array (`questionResults`, `suspiciousSegments`) is strictly bounded; unknown ghost fields are rejected via `.keys().hasOnly(...)`.
5. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time`; `createdAt` is immutable on update.
6. **Verified Email Gate**: All standard authenticated writes require `request.auth.token.email_verified == true`.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Role Escalation on Registration**: Student creates `/users/{uid}` with `role: "admin"` -> DENIED.
2. **Shadow Field Injection**: Student updates `/users/{uid}` with extra ghost key `{ isVerified: true }` -> DENIED.
3. **Self-Mark Tampering**: Student updates `/submissions/{id}` changing `totalMarksObtained: 100` -> DENIED.
4. **Email Spoofing (Unverified)**: Request with `email: "trabap833@gmail.com"` and `email_verified: false` -> DENIED.
5. **PII Scraping**: Student A calls `get` or `list` on `/users/{studentB}` -> DENIED.
6. **Cross-Student Submission Read**: Student A queries `/submissions` without `studentUid == auth.uid` -> DENIED.
7. **ID Poisoning**: Creating `/submissions/invalid$id!with/slashes` or >128 char ID -> DENIED.
8. **Timestamp Spoofing**: Creating `/submissions/{id}` with backdated `createdAt` (`!= request.time`) -> DENIED.
9. **Immutable Owner Rewrite**: Teacher/Student attempts to overwrite `studentUid` on `/submissions/{id}` -> DENIED.
10. **Non-Admin Policy Modification**: Student or Teacher attempts to create/edit `/policies/{id}` -> DENIED.
11. **Unbounded Array Exhaustion**: Submitting `questionResults` with > 100 items or `suspiciousSegments` > 30 items -> DENIED.
12. **Teacher Role Grant Spoofing**: Teacher attempts to write `/admins/{uid}` -> DENIED.
