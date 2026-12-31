import type { MigrationState } from './store/migrations.js';
import type { SqliteDatabase } from './store/sqlite.js';
import type {
  ActorRow,
  ApprovalRequestRow,
  AuditLogRow,
  BootstrapTokenRow,
  IdempotencyRecord,
  LedgerEventRow,
  MembershipRow,
  PrivacyReviewRow,
  TokenRow,
  UiSessionRow,
  DecisionJournalRow,
  DecisionRuleRow,
  MemoryConsolidationRow,
  ObservationEmbeddingRow,
  ObservationFilter,
  ObservationQueryOptions,
  ObservationRow,
  ObservationType,
  ObservationVersionRow,
  ProjectAliasKind,
  ProjectAliasRow,
  ProjectRow,
  ProjectContextRow,
  ProjectContextVersionRow,
  PromptRow,
  RankedObservationRow,
  RelationRow,
  Scope,
  SessionFinalizationRow,
  SessionRecord,
  SessionRow,
  RankedSkillRow,
  SkillCandidateRow,
  SkillCandidateStatus,
  SkillOutcomeRow,
  SkillRow,
  SkillVersionRow,
  TagRow,
  ObservationTagRow,
  VaultIndexEntryRow,
  VaultIndexStateRow,
  VaultWritebackRow,
  WorkspaceRow,
} from './types.js';

export interface RepositoryDiagnostics {
  journal_mode: string;
  foreign_keys: number;
  busy_timeout: number;
  synchronous: number;
  integrity: string[];
  foreign_key_violations: number;
  fts_ok: boolean | null;
  migrations: MigrationState;
  schema_tables: string[];
  counts: Record<string, number>;
}

export interface MemoryRepository {
  close(): void;
  transaction<T>(fn: () => T): T;
  getDiagnostics(): RepositoryDiagnostics;
  /** Raw SQLite handle for sync/migration tables added in schema v6. */
  database(): SqliteDatabase;

  getOrCreateDefaultWorkspace(now: string): WorkspaceRow;
  getWorkspaceBySlug(slug: string): WorkspaceRow | null;
  getWorkspaceById(id: string): WorkspaceRow | null;
  listWorkspaces(): WorkspaceRow[];
  insertWorkspace(row: WorkspaceRow): void;
  updateWorkspaceSettings(workspaceId: string, settingsJson: string, now: string): void;
  getOrCreateDefaultActor(workspaceId: string, now: string): ActorRow;
  getActorById(id: string): ActorRow | null;
  getActorByKey(workspaceId: string, actorKey: string): ActorRow | null;
  listActors(workspaceId: string): ActorRow[];
  insertActor(row: ActorRow): void;

  getMembership(workspaceId: string, actorId: string): MembershipRow | null;
  insertMembership(row: MembershipRow): void;
  updateMembership(row: MembershipRow): void;
  deleteMembership(workspaceId: string, actorId: string): number;
  listMemberships(workspaceId: string): MembershipRow[];

  insertToken(row: TokenRow): void;
  getTokenByPrefix(prefix: string): TokenRow | null;
  getTokenById(workspaceId: string, id: string): TokenRow | null;
  listTokens(workspaceId: string): TokenRow[];
  updateToken(row: TokenRow): void;

  insertBootstrapToken(row: BootstrapTokenRow): void;
  getBootstrapTokenByPrefix(prefix: string): BootstrapTokenRow | null;
  updateBootstrapToken(row: BootstrapTokenRow): void;

  insertUiSession(row: UiSessionRow): void;
  getUiSessionByHash(sessionHash: string): UiSessionRow | null;
  updateUiSession(row: UiSessionRow): void;
  listUiSessions(workspaceId: string): UiSessionRow[];

  insertApprovalRequest(row: ApprovalRequestRow): void;
  getApprovalRequest(workspaceId: string, id: string): ApprovalRequestRow | null;
  listApprovalRequests(
    workspaceId: string,
    filter?: {
      status?: ApprovalRequestRow['status'];
      entityType?: string;
      entityId?: string;
      limit?: number;
    },
  ): ApprovalRequestRow[];
  findPendingApproval(
    workspaceId: string,
    entityType: string,
    entityId: string,
    action?: string,
  ): ApprovalRequestRow | null;
  updateApprovalRequest(row: ApprovalRequestRow): void;

  insertPrivacyReview(row: PrivacyReviewRow): void;
  getPrivacyReview(workspaceId: string, id: string): PrivacyReviewRow | null;
  listPrivacyReviews(
    workspaceId: string,
    filter?: {
      status?: PrivacyReviewRow['status'];
      entityType?: string;
      entityId?: string;
      limit?: number;
    },
  ): PrivacyReviewRow[];
  findPendingPrivacyReview(
    workspaceId: string,
    entityType: string,
    entityId: string,
  ): PrivacyReviewRow | null;
  updatePrivacyReview(row: PrivacyReviewRow): void;

  getLastAuditEntry(): AuditLogRow | null;
  insertAuditEntry(row: Omit<AuditLogRow, 'seq'>): AuditLogRow;
  listAuditEntries(
    workspaceId: string,
    options?: { limit?: number; afterSeq?: number },
  ): AuditLogRow[];
  listAllAuditEntries(): AuditLogRow[];

  getProjectById(id: string): ProjectRow | null;
  getProjectByCanonicalName(workspaceId: string, canonicalName: string): ProjectRow | null;
  getProjectByAlias(workspaceId: string, kind: ProjectAliasKind, hash: string): ProjectRow | null;
  insertProject(row: ProjectRow): void;
  listProjects(workspaceId: string): Array<ProjectRow & { observation_count: number }>;
  updateProject(row: ProjectRow): void;
  hardDeleteProject(workspaceId: string, id: string): number;
  addProjectAlias(row: ProjectAliasRow): 'added' | 'exists_same' | 'conflict';
  removeProjectAlias(projectId: string, kind: ProjectAliasKind, aliasHash: string): number;
  listProjectAliases(projectId: string): ProjectAliasRow[];
  listProjectObservations(workspaceId: string, projectId: string): ObservationRow[];
  listProjectSkills(workspaceId: string, projectId: string): SkillRow[];
  listProjectContextsAll(workspaceId: string, projectId: string): ProjectContextRow[];
  listProjectDecisionRulesAll(workspaceId: string, projectId: string): DecisionRuleRow[];
  listProjectPromptsAll(workspaceId: string, projectId: string): PromptRow[];

  insertObservation(row: ObservationRow): void;
  updateObservation(row: ObservationRow): void;
  getObservation(workspaceId: string, id: string): ObservationRow | null;
  listSessionObservations(workspaceId: string, sessionId: string): ObservationRow[];
  findLivingByTopicKey(
    workspaceId: string,
    projectId: string,
    scope: Scope,
    topicKey: string,
  ): ObservationRow | null;
  findDedupeCandidate(
    workspaceId: string,
    projectId: string,
    scope: Scope,
    type: ObservationType,
    title: string,
    normHash: string,
    sinceIso: string,
  ): ObservationRow | null;
  findObservationIdsByPrefix(workspaceId: string, rawPrefix: string): string[];
  hardDeleteObservation(workspaceId: string, id: string): number;
  queryObservations(
    filter: ObservationFilter,
    options?: ObservationQueryOptions,
  ): ObservationRow[];
  countObservations(filter: ObservationFilter): number;
  /** Approximate corpus size in UTF-8 bytes: title + 1 separator + content per matching row. */
  sumObservationTextBytes(filter: ObservationFilter): number;
  searchFts(
    filter: ObservationFilter,
    ftsMatch: string,
    limit: number,
  ): RankedObservationRow[];
  /** FTS match without bm25 ranking: stops at the first `limit` rows (candidate detection). */
  searchFtsUnranked(
    filter: ObservationFilter,
    ftsMatch: string,
    limit: number,
  ): ObservationRow[];
  listForLike(
    filter: ObservationFilter,
    terms: readonly string[],
    limit: number,
  ): ObservationRow[];

  insertObservationVersion(row: ObservationVersionRow): void;
  listObservationVersions(
    observationId: string,
    options?: { limit?: number; maxRevisionExclusive?: number },
  ): ObservationVersionRow[];
  listAllObservationVersions(observationId: string): ObservationVersionRow[];
  countObservationVersions(observationId: string): number;

  setObservationTags(
    workspaceId: string,
    observationId: string,
    tags: readonly string[],
    now: string,
  ): void;
  insertTagIgnore(row: TagRow): void;
  listTags(workspaceId: string): TagRow[];
  listAllObservationTags(workspaceId: string): ObservationTagRow[];

  insertSession(
    row: SessionRow & { parent_session_id?: string | null; root_session_id?: string | null },
  ): void;
  listSessions(workspaceId: string): SessionRow[];
  listSessionRecords(workspaceId: string, projectId?: string | null): SessionRecord[];
  getSession(workspaceId: string, id: string): SessionRecord | null;
  updateSession(row: SessionRecord): void;
  findLatestSession(workspaceId: string, projectId?: string | null): SessionRecord | null;
  insertSessionFinalization(row: SessionFinalizationRow): void;
  getSessionFinalization(workspaceId: string, sessionId: string): SessionFinalizationRow | null;
  getIdempotencyRecord(
    workspaceId: string,
    op: string,
    clientRequestId: string,
  ): IdempotencyRecord | null;
  insertIdempotencyRecord(row: IdempotencyRecord): void;
  countLedgerEventsByType(workspaceId: string): Array<{ eventType: string; count: number }>;

  insertRelation(row: RelationRow): void;
  updateRelation(row: RelationRow): void;
  getRelation(workspaceId: string, id: string): RelationRow | null;
  findRelationByJudgmentId(workspaceId: string, judgmentId: string): RelationRow | null;
  findRelationBetween(
    workspaceId: string,
    sourceObservationId: string,
    targetObservationId: string,
  ): RelationRow | null;
  listRelations(workspaceId: string): RelationRow[];
  listRelationsForObservation(workspaceId: string, observationId: string): RelationRow[];

  listProjectContexts(
    workspaceId: string,
    filter?: { projectId?: string | null; status?: ProjectContextRow['status']; scope?: ProjectContextRow['scope'] },
  ): ProjectContextRow[];
  getProjectContext(workspaceId: string, id: string): ProjectContextRow | null;
  findLiveProjectContext(
    workspaceId: string,
    projectId: string | null,
    scope: ProjectContextRow['scope'],
  ): ProjectContextRow | null;
  insertProjectContext(row: ProjectContextRow): void;
  updateProjectContext(row: ProjectContextRow): void;
  insertProjectContextVersion(row: ProjectContextVersionRow): void;
  listProjectContextVersions(contextId: string, limit?: number): ProjectContextVersionRow[];

  insertDecisionRule(row: DecisionRuleRow): void;
  updateDecisionRule(row: DecisionRuleRow): void;
  getDecisionRule(workspaceId: string, id: string): DecisionRuleRow | null;
  listDecisionRules(
    workspaceId: string,
    filter?: {
      projectId?: string | null;
      includeWorkspaceWide?: boolean;
      status?: DecisionRuleRow['status'];
      limit?: number;
    },
  ): DecisionRuleRow[];
  insertDecisionJournal(row: DecisionJournalRow): void;
  listDecisionJournal(
    workspaceId: string,
    filter?: { ruleId?: string; limit?: number },
  ): DecisionJournalRow[];

  upsertObservationEmbedding(row: ObservationEmbeddingRow): void;
  getObservationEmbedding(
    workspaceId: string,
    observationId: string,
    model: string,
  ): ObservationEmbeddingRow | null;
  listObservationEmbeddings(workspaceId: string, model: string): ObservationEmbeddingRow[];
  deleteObservationEmbeddingsExcept(
    workspaceId: string,
    model: string,
    observationIds: readonly string[],
  ): number;

  insertConsolidation(row: MemoryConsolidationRow): void;
  updateConsolidation(row: MemoryConsolidationRow): void;
  getConsolidation(workspaceId: string, id: string): MemoryConsolidationRow | null;
  findConsolidationByFingerprint(
    workspaceId: string,
    fingerprint: string,
  ): MemoryConsolidationRow | null;

  upsertVaultIndexEntry(row: VaultIndexEntryRow): void;
  getVaultIndexEntry(workspaceId: string, path: string): VaultIndexEntryRow | null;
  listVaultIndexEntries(workspaceId: string): VaultIndexEntryRow[];
  deleteVaultIndexEntry(workspaceId: string, path: string): void;
  replaceVaultIndexState(row: VaultIndexStateRow): void;
  getVaultIndexState(workspaceId: string): VaultIndexStateRow | null;
  insertVaultWriteback(row: VaultWritebackRow): void;
  updateVaultWriteback(row: VaultWritebackRow): void;
  listVaultWritebacks(
    workspaceId: string,
    filter?: { status?: VaultWritebackRow['status']; limit?: number },
  ): VaultWritebackRow[];

  insertPrompt(row: PromptRow): void;
  getPromptByInboxKey(workspaceId: string, inboxKey: string): PromptRow | null;
  listPrompts(workspaceId: string, projectId?: string): PromptRow[];

  insertLedgerEvent(row: LedgerEventRow): void;
  listLedgerEvents(workspaceId: string, limit: number): LedgerEventRow[];
  listLedgerEventsBySession(workspaceId: string, sessionId: string, limit: number): LedgerEventRow[];

  insertSkill(row: SkillRow): void;
  updateSkill(row: SkillRow): void;
  getSkill(workspaceId: string, id: string): SkillRow | null;
  getSkillBySlug(
    workspaceId: string,
    projectId: string | null,
    slug: string,
  ): SkillRow | null;
  listSkills(workspaceId: string): SkillRow[];
  findSkillIdsByPrefix(workspaceId: string, rawPrefix: string): string[];
  searchSkillsFts(
    workspaceId: string,
    ftsMatch: string,
    limit: number,
  ): RankedSkillRow[];
  listSkillsForLike(
    workspaceId: string,
    terms: readonly string[],
    limit: number,
  ): SkillRow[];
  insertSkillVersion(row: SkillVersionRow): void;
  listSkillVersions(skillId: string, limit?: number): SkillVersionRow[];
  insertSkillOutcome(row: SkillOutcomeRow): void;
  updateSkillOutcome(row: SkillOutcomeRow): void;
  listSkillOutcomes(workspaceId: string, skillId: string): SkillOutcomeRow[];
  listAllSkillOutcomes(workspaceId: string): SkillOutcomeRow[];
  hardDeleteSkill(workspaceId: string, id: string): number;
  hardDeletePrompt(workspaceId: string, id: string): number;
  listLedgerEventsRange(workspaceId: string, sinceIso: string, untilIso?: string): LedgerEventRow[];
  insertSkillCandidate(row: SkillCandidateRow): void;
  updateSkillCandidate(row: SkillCandidateRow): void;
  getSkillCandidateByDedupeKey(workspaceId: string, dedupeKey: string): SkillCandidateRow | null;
  listSkillCandidates(
    workspaceId: string,
    filter?: { projectId?: string | null; status?: SkillCandidateStatus; limit?: number },
  ): SkillCandidateRow[];
  countOpenConflicts(workspaceId: string, projectId: string | null): number;
}
