# Security Specification & Payload-First TDD (`security_spec.md`)

## 1. Data Invariants
1. **Unauthenticated Student Exam Isolation**: Students must be able to take exams without logging in, while NEVER being able to list or read `/questions_admin`, `/roster`, `/attempts`, `/admins`, or `/error_logs`. Answer keys are isolated from `questions_public`.
2. **Admin Identity & Verified Email Guarantee**: Admin access is granted ONLY to the bootstrapped admin email (`yysnthm@gmail.com`) with `email_verified == true`, or a UID explicitly registered under `/admins/{uid}` by a verified bootstrapped admin. Unverified emails or custom claims are rejected.
3. **PII Isolation**: Student PII (`namaLengkap`, `ttl`) resides exclusively in `/roster/{nisId}` and `/attempts/{attemptId}`, both of which forbid unauthenticated reads and forbid non-admin `list` queries. Non-PII student status badges use `/student_progress/{progressId}` and `/remedial_grants/{nisId}`.
4. **Atomic Attempt + Progress Sync (`existsAfter`)**: Creating a document in `/attempts/{attemptId}` MUST occur atomically in the same batch as creating/updating `/student_progress/{progressId}`, verified by `existsAfter(...)`, and requires `createdAt == request.time`.
5. **Privilege Lock on Roster Auto-Sync**: Unauthenticated students auto-registering `/roster/{nisId}` on exam submission can ONLY create with `izinRemedialKhusus == false`, or update non-privileged identity fields (`namaLengkap`, `ttl`, `program`, `kelas`, `updatedAt`) without altering `nis` or `izinRemedialKhusus`.
6. **Strict Schema, Key Allowlisting, & Size Guards**: Every document enforces exact `hasAll` + `hasOnly` keys, type checks, enum checks, regex-guarded IDs (`^[a-zA-Z0-9_\-]+$`, max 128 chars), and bounded string/map sizes (e.g., `logoUrl <= 400000` chars).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow/Ghost Field Injection on Attempt Create**: Including extra key `isAdminOverride: true` in `/attempts/{attemptId}` -> REJECTED (`hasOnly` check fails).
2. **Email Spoofing (Unverified Admin Email)**: Token with `email: "yysnthm@gmail.com"` and `email_verified: false` reading `/questions_admin` -> REJECTED (`email_verified == true` required).
3. **PII Blanket Read on Roster**: Unauthenticated user calling `get` or `list` on `/roster` -> REJECTED (`isAdmin()` / `isBootstrappedAdmin()` required).
4. **Privilege Escalation on Roster Auto-Register**: Unauthenticated student creating `/roster/{nisId}` with `izinRemedialKhusus: true` -> REJECTED (`izinRemedialKhusus == false` enforced for non-admins).
5. **Privilege Tampering on Roster Update**: Unauthenticated student updating `/roster/{nisId}` to flip `izinRemedialKhusus` or change `nis` -> REJECTED (`affectedKeys().hasOnly(...)` + equality checks reject).
6. **Self-Assigned Admin Role**: Signed-in non-admin user creating `/admins/{uid}` with `role: "admin"` -> REJECTED (`isBootstrappedAdmin()` required).
7. **Orphaned Attempt Without Atomic Progress Sync**: Creating `/attempts/{attemptId}` without writing `/student_progress/{progressId}` in the same batch -> REJECTED (`existsAfter` check fails).
8. **Backdated Timestamp Spoofing on Attempt**: Creating `/attempts/{attemptId}` with client-fabricated `createdAt` (`!= request.time`) -> REJECTED (`createdAt == request.time` required).
9. **Resource Poisoning / Oversized Logo**: Writing `/config/public` with `logoUrl` exceeding 400,000 characters -> REJECTED (`size() <= 400000` enforced).
10. **ID Poisoning**: Single-document access using an invalid document ID containing slashes, spaces, or >128 chars (`../admin`) -> REJECTED (`isValidId()` regex + size check).
11. **Answer Key Scraping via List Query**: Calling `list` on `/exam_keys` or `/questions_admin` as a student -> REJECTED (`allow list: if false;` on `exam_keys`, `isBootstrappedAdmin()` on `questions_admin`).
12. **Score / Attempt Tampering**: Student attempting `update` or `delete` on an existing `/attempts/{attemptId}` to change `nilai` or `statusKelulusan` -> REJECTED (attempts `update`/`delete` restricted to `isAdmin()`).
