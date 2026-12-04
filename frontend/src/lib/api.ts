const BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

function token() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("jwt");
}

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload === "string" && payload.trim()) return payload;
  if (!payload || typeof payload !== "object") return fallback;

  const response = payload as { detail?: unknown; message?: unknown };
  if (typeof response.detail === "string" && response.detail.trim()) return response.detail;
  if (typeof response.message === "string" && response.message.trim()) return response.message;

  // FastAPI/Pydantic validation errors use an array of {loc, msg} objects.
  // Formatting it here prevents a useful 4xx response from becoming the
  // unhelpful "[object Object]" in every frontend error state.
  if (Array.isArray(response.detail)) {
    const messages = response.detail.flatMap((issue) => {
      if (!issue || typeof issue !== "object") return [];
      const value = issue as { loc?: unknown; msg?: unknown };
      if (typeof value.msg !== "string" || !value.msg.trim()) return [];
      const path = Array.isArray(value.loc)
        ? value.loc.filter((part): part is string => typeof part === "string" && part !== "body").join(" → ")
        : "";
      return [path ? `${path}: ${value.msg}` : value.msg];
    });
    if (messages.length) return messages.join(". ");
  }

  return fallback;
}

async function req<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const jwt = token();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (jwt) headers["Authorization"] = `Bearer ${jwt}`;

  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => null);
    throw new Error(errorMessage(err, res.statusText || "Request failed"));
  }
  return res.json();
}

async function reqBlob(path: string, options: RequestInit = {}): Promise<Blob> {
  const jwt = token();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (jwt) headers["Authorization"] = `Bearer ${jwt}`;
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  if (!res.ok) {
    const err: unknown = await res.json().catch(() => null);
    throw new Error(errorMessage(err, res.statusText || "Request failed"));
  }
  return res.blob();
}

export const api = {
  // Auth
  signup: (email: string, password: string) =>
    req<{ token: string; user: User }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    req<{ token: string; user: User }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  me: () => req<User>("/auth/me"),

  // Searches
  getSearches: () => req<Search[]>("/searches"),
  createSearch: (data: CreateSearchPayload) =>
    req<Search>("/searches", { method: "POST", body: JSON.stringify(data) }),
  patchSearch: (id: string, active: boolean) =>
    req<Search>(`/searches/${id}`, { method: "PATCH", body: JSON.stringify({ active }) }),
  deleteSearch: (id: string) =>
    req<void>(`/searches/${id}`, { method: "DELETE" }),

  // Profile
  getProfile: () => req<Profile>("/profile"),
  updateProfile: (data: Partial<Profile>) =>
    req<{ updated: boolean }>("/profile", { method: "PUT", body: JSON.stringify(data) }),

  // Telegram
  startTelegramLink: () =>
    req<{ code: string; instructions: string; expires_in_minutes: number }>("/telegram/start-link", {
      method: "POST",
    }),

  // Jobs
  getJobs: (minScore = 0, limit = 20, applied?: boolean, dismissed?: boolean, autoFiltered?: boolean, cursor?: string | null) =>
    req<{ items: Job[]; count: number; next_cursor?: string | null }>(
      `/jobs?min_score=${minScore}&limit=${limit}${applied !== undefined ? `&applied=${applied}` : ""}${dismissed !== undefined ? `&dismissed=${dismissed}` : ""}${autoFiltered !== undefined ? `&auto_filtered=${autoFiltered}` : ""}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`
    ),
  createInterviewBrief: (jobId: string) =>
    req<InterviewBrief>("/jobs/interview-brief", { method: "POST", body: JSON.stringify({ job_id: jobId }) }),
  setJobApplied: (jobId: string, applied: boolean) =>
    req<{ job_id: string; applied: boolean }>("/jobs/applied", {
      method: "PATCH",
      body: JSON.stringify({ job_id: jobId, applied }),
    }),
  setJobDismissed: (jobId: string, dismissed: boolean) =>
    req<{ job_id: string; dismissed: boolean }>("/jobs/dismissed", {
      method: "PATCH",
      body: JSON.stringify({ job_id: jobId, dismissed }),
    }),
  setJobFilterOverride: (jobId: string, filterOverride: boolean) =>
    req<{ job_id: string; filter_override: boolean }>("/jobs/filter-override", {
      method: "PATCH",
      body: JSON.stringify({ job_id: jobId, filter_override: filterOverride }),
    }),

  getLinkedInSessionStatus: () =>
    req<{ blocked_until: string | null; needs_reconnect: boolean }>("/linkedin/session-status"),
  updateLinkedInSession: (liAt: string) =>
    req<{ updated: boolean }>("/linkedin/session", {
      method: "PUT",
      body: JSON.stringify({ li_at: liAt }),
    }),

  // Conversational discovery
  queryJobAssistant: (messages: JobAssistantMessage[]) =>
    req<JobAssistantResponse>("/job-assistant/query", { method: "POST", body: JSON.stringify({ messages }) }),
  monitorAssistantSearch: (data: JobAssistantIntent) =>
    req<{ search: Search; triggered: boolean }>("/job-assistant/monitor", { method: "POST", body: JSON.stringify(data) }),

  // Scraper
  runScraper: () => req<{ triggered: boolean }>("/scraper/run", { method: "POST" }),
  getScrapeRuns: (limit = 8) => req<ScrapeRun[]>(`/scrape-runs?limit=${limit}`),
  rescoreJobs: () => req<{ triggered: boolean }>("/scraper/run?mode=rescore", { method: "POST" }),
  refreshJobsForCv: () => req<{ triggered: boolean }>("/scraper/run?mode=profile_refresh", { method: "POST" }),
  refreshJobEligibility: () => req<{ triggered: boolean }>("/scraper/run?mode=eligibility_refresh", { method: "POST" }),

  // Interviews
  getInterviews: () => req<Interview[]>("/interviews"),
  createInterview: (data: Omit<Interview, "interview_id" | "user_id" | "created_at" | "updated_at">) =>
    req<Interview>("/interviews", { method: "POST", body: JSON.stringify(data) }),
  patchInterview: (id: string, data: Partial<Pick<Interview, "stage" | "scheduled_at" | "location" | "notes">>) =>
    req<Interview>(`/interviews/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteInterview: (id: string) =>
    req<void>(`/interviews/${id}`, { method: "DELETE" }),
  draftFollowup: (id: string) =>
    req<{ subject: string; body: string }>(`/interviews/${id}/followup`, { method: "POST" }),

  // Resume Builder
  parseResumeFile: (file: File) => {
    const jwt = token();
    const form = new FormData();
    form.append("file", file);
    return fetch(`${BASE}/resume/parse`, {
      method: "POST",
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
      body: form,
    }).then(async (res) => {
      if (!res.ok) { const e: unknown = await res.json().catch(() => null); throw new Error(errorMessage(e, res.statusText || "Request failed")); }
      return res.json() as Promise<ResumeData>;
    });
  },
  parseResumeDriveUrl: (driveUrl: string) => {
    const jwt = token();
    const form = new FormData();
    form.append("drive_url", driveUrl);
    return fetch(`${BASE}/resume/parse`, {
      method: "POST",
      headers: jwt ? { Authorization: `Bearer ${jwt}` } : {},
      body: form,
    }).then(async (res) => {
      if (!res.ok) { const e: unknown = await res.json().catch(() => null); throw new Error(errorMessage(e, res.statusText || "Request failed")); }
      return res.json() as Promise<ResumeData>;
    });
  },
  getResume: () => req<Partial<ResumeData>>("/resume"),
  saveResume: (data: ResumeData) =>
    req<{ saved: boolean }>("/resume", { method: "PUT", body: JSON.stringify(data) }),
  generateResume: (resume: ResumeData, template: ResumeTemplate, compile = true) =>
    reqBlob("/resume/generate", {
      method: "POST",
      body: JSON.stringify({ resume, template, compile }),
    }),
  checkResume: (body: { resume?: ResumeData; job_description?: string; job_id?: string }) =>
    req<ResumeCheckResult>("/resume/check", { method: "POST", body: JSON.stringify(body) }),
  atsCheck: (body: { template: ResumeTemplate; job_description?: string; job_id?: string }) =>
    req<AtsCheckResult>("/resume/ats-check", { method: "POST", body: JSON.stringify(body) }),
  expandProfile: () => req<ExpandResult>("/resume/expand", { method: "POST" }),
  upskill: (body: { job_description?: string; job_id?: string }) =>
    req<UpskillResult>("/resume/upskill", { method: "POST", body: JSON.stringify(body) }),
  answerCareerQuestion: (body: { question: string; job_description?: string; job_id?: string }) =>
    req<{ answer: string }>("/resume/career-answer", { method: "POST", body: JSON.stringify(body) }),
  prepareApplicationAnswers: (body: { job_description?: string; job_id?: string; company?: string; role?: string }) =>
    req<{ why_this_role: string; team_contribution: string }>("/resume/application-answers", {
      method: "POST", body: JSON.stringify(body),
    }),
  tailorResume: (body: { job_description?: string; job_id?: string; company?: string; role?: string; hidden_keywords?: boolean; draft_id?: string }) =>
    req<ResumeData>("/resume/tailor", { method: "POST", body: JSON.stringify(body) }),
  translateResume: (language: string) =>
    req<ResumeData>("/resume/translate", { method: "POST", body: JSON.stringify({ language }) }),
  generateCoverLetter: (body: { job_description?: string; job_id?: string; company?: string; role?: string; draft_id?: string }) =>
    req<{ letter: string }>("/resume/cover-letter", { method: "POST", body: JSON.stringify(body) }),
  listResumeDrafts: () => req<{ items: ResumeDraftSummary[] }>("/resume/drafts"),
  getResumeDraft: (draftId: string) => req<ResumeDraft>(`/resume/drafts/${draftId}`),
  saveResumeDraft: (draftId: string, body: { kind: "tailor" | "cover"; job_description: string; company: string; role: string; job_id?: string }) =>
    req<ResumeDraft>(`/resume/drafts/${draftId}`, { method: "PUT", body: JSON.stringify(body) }),
  deleteResumeDraft: (draftId: string) =>
    req<{ deleted: boolean }>(`/resume/drafts/${draftId}`, { method: "DELETE" }),
  downloadCoverLetter: (resume: ResumeData, letter: string, compile = true) =>
    reqBlob("/resume/cover-letter/generate", {
      method: "POST",
      body: JSON.stringify({ resume, letter, compile }),
    }),
  saveCvHistory: (body: { company: string; role: string; template: ResumeTemplate; language?: string; job_id?: string; resume: ResumeData }) =>
    req<CvHistoryEntry>("/resume/history", { method: "POST", body: JSON.stringify(body) }),
  getCvHistory: () => req<CvHistoryEntry[]>("/resume/history"),
  getCvHistoryItem: (createdAt: string) =>
    req<CvHistoryArtifact>(`/resume/history/item?created_at=${encodeURIComponent(createdAt)}`),
  downloadCvHistory: (created_at: string) =>
    reqBlob("/resume/history/download", { method: "POST", body: JSON.stringify({ created_at }) }),
  deleteCvHistory: (created_at: string) =>
    req<{ deleted: string }>(`/resume/history?created_at=${encodeURIComponent(created_at)}`, { method: "DELETE" }),
};

export interface User {
  user_id: string;
  email: string;
  telegram_chat_id: string | null;
  score_threshold: number;
  created_at: string;
}

export type SearchSource =
  | "linkedin"
  | "greenhouse"
  | "lever"
  | "ashby"
  | "workable"
  | "smartrecruiters"
  | "workday"
  | "deel"
  | "remoteok"
  | "workingnomads"
  | "remotive"
  | "arbeitnow"
  | "compujobs"
  | "onlinejobs"
  | "yc"
  | "freehire"
  | "hashtagweb3"
  | "wellfound"
  | "simplyhired"
  | "justjoin"
  | "dixcover"
  | "multi_board";

export type Seniority = "" | "internship" | "entry" | "associate" | "mid" | "senior" | "staff" | "director" | "executive";
export type SeniorityLevel = Exclude<Seniority, "">;

export interface Search {
  search_id: string;
  user_id: string;
  url: string;
  label: string;
  source: SearchSource;
  ats_slug: string;
  keywords: string;
  location_filter: string;
  job_title: string;
  seniority: Seniority;
  seniorities?: SeniorityLevel[];
  max_years_experience?: number | null;
  experience_skill?: string;
  max_skill_years?: number | null;
  company_size_hints?: CompanySizeHint[];
  active: boolean;
  created_at: string;
}

export interface CreateSearchPayload {
  url?: string;
  label: string;
  source: SearchSource;
  ats_slug?: string;
  keywords?: string;
  location_filter?: string;
  job_title?: string;
  seniority?: Seniority;
  seniorities?: SeniorityLevel[];
  max_years_experience?: number | null;
  experience_skill?: string;
  max_skill_years?: number | null;
  company_size_hints?: CompanySizeHint[];
}

export interface JobAssistantMessage {
  role: "user" | "assistant";
  content: string;
}

export interface JobAssistantIntent {
  reply: string;
  job_title: string;
  keywords: string[];
  location_filter: string;
  seniority: Seniority;
  needs_clarification: boolean;
}

export interface JobAssistantResponse {
  intent: JobAssistantIntent;
  matches: Job[];
}

export interface Profile {
  must_have: string[];
  nice_to_have: string[];
  deal_breakers: string[];
  prefer: string[];
  score_threshold: number;
  // Legacy single-value preference, kept while existing profiles migrate.
  seniority: Seniority;
  // Every level the candidate wants to consider. This makes "Junior or Mid"
  // expressible without accepting every level in LinkedIn's Mid-Senior bucket.
  target_seniorities: SeniorityLevel[];
  // null/0 means no cap; otherwise a posting with a higher explicit minimum
  // is filtered before scoring and notification.
  max_required_years: number | null;
  eligible_regions: string[];
  notify_telegram: boolean;
  notify_whatsapp: boolean;
  whatsapp_phone: string;
}

export type RegionScope = "worldwide" | "latam" | "restricted";

// Best-effort guess from the posting's own text (see shared/seniority.py's
// extract_company_size_hint) — never a verified employee count. Always
// surface it in the UI as an estimate, not a fact.
export type CompanySizeHint = "startup" | "midsize" | "enterprise";

// "linkedin" = LinkedIn's own self-reported employee-count range (from the
// company's About page, see scraper/linkedin.py's fetch_linkedin_company_size)
// — still an estimate/bucket, not an audited headcount, but more authoritative
// than "description" (a regex guess over the posting's own text).
export type CompanySizeSource = "linkedin" | "description";

export type InterviewStage =
  | "applied" | "phone" | "technical" | "onsite" | "offer"
  | "accepted" | "rejected" | "withdrawn";

export interface Interview {
  interview_id: string;
  user_id: string;
  company: string;
  role: string;
  stage: InterviewStage;
  scheduled_at: string | null;
  location: string | null;
  notes: string;
  job_id: string | null;
  job_score: number | null;
  job_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Job {
  job_id: string;
  title: string;
  company: string;
  location: string;
  url: string;
  description?: string;
  posted_date: string | null;
  seniority_level: Seniority | null;
  min_years_experience: number | null;
  region_scope: RegionScope | null;
  company_size_hint: CompanySizeHint | null;
  company_size_source: CompanySizeSource | null;
  company_size_raw: string | null;
  // Best-effort {years, context} pairs pulled from the posting's own text —
  // e.g. {years: 5, context: "Python"} — see shared/seniority.py's
  // extract_experience_mentions. Never a verified/confirmed requirement.
  experience_mentions: { years: number; context: string }[];
  // Names of the saved searches that found this posting. Older jobs may not
  // have provenance because they were saved before this field existed.
  search_labels?: string[];
  score: number;
  summary: string;
  reasons: string[];
  // Explicit job requirements that the scorer could not find in the saved CV.
  // This field is normally present only on filtered (SKIP) postings.
  missing_required_skills?: string[];
  deal_breaker: boolean;
  // True only after you explicitly keep a false positive from Filtered.
  // It remains auditable through the original deal_breaker reasons.
  filter_override?: boolean;
  recommendation: "APPLY" | "MAYBE" | "SKIP";
  notified: boolean;
  timestamp: string;
  // Older rows saved before this feature existed never got `applied` set at
  // all — treat undefined/missing the same as false everywhere this is read.
  applied?: boolean;
  applied_at?: string | null;
  dismissed?: boolean;
  dismissed_at?: string | null;
}

export type ScrapeSourceStatus = "success" | "blocked" | "paused" | "failed" | "pending";

export interface ScrapeRunSource {
  source: string;
  status: ScrapeSourceStatus;
  fetched: number;
  added: number;
  seen: number;
  filtered: number;
  scored: number;
  pending: number;
  notified: number;
  message?: string;
}

export interface ScrapeRun {
  run_id: string;
  started_at: string;
  finished_at: string;
  status: "success" | "degraded" | "failed";
  new_jobs: number;
  notified: number;
  sources: ScrapeRunSource[];
}

export interface InterviewBriefSource {
  title: string;
  summary: string;
  published_at: string;
  source: string;
  url: string;
}

export interface InterviewBriefItem {
  term?: string;
  metric?: string;
  name?: string;
  why_it_matters?: string;
  basis?: string;
}

export interface InterviewBrief {
  company: string;
  role: string;
  generated_at: string;
  overview: string;
  industry_concepts: InterviewBriefItem[];
  metrics_to_know: InterviewBriefItem[];
  recent_trends: string[];
  recent_launches: { item: string; evidence: string }[];
  pain_points_addressed: string[];
  open_challenges: string[];
  competitors: InterviewBriefItem[];
  business_model: string;
  revenue_drivers: string[];
  positioning: string;
  interview_angles: string[];
  evidence_gaps: string[];
  sources: InterviewBriefSource[];
}

// ── Resume Builder ────────────────────────────────────────────────────────────

export interface ResumeExperience {
  title: string;
  company: string;
  location: string;
  start_date: string;
  end_date: string;
  bullets: string[];
}

export interface ResumeEducation {
  degree: string;
  school: string;
  location: string;
  year: string;
  gpa: string;
}

export interface ResumeProject {
  name: string;
  description: string;
  url: string;
  bullets: string[];
}

export interface ResumeSkills {
  languages: string[];
  frameworks: string[];
  tools: string[];
  other: string[];
}

export interface ResumeData {
  name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  github: string;
  website: string;
  summary: string;
  experience: ResumeExperience[];
  education: ResumeEducation[];
  skills: ResumeSkills;
  hidden_keywords?: string[];
  projects: ResumeProject[];
  certifications: string[];
}

export type ResumeTemplate = "typst-modern" | "typst-silver" | "latex-us";

export interface ResumeDraftSummary {
  draft_id: string;
  kind: "tailor" | "cover";
  company: string;
  role: string;
  job_id: string;
  status: "draft" | "done" | "failed";
  error: string;
  created_at: string;
  updated_at: string;
}

export interface ResumeDraft extends ResumeDraftSummary {
  job_description: string;
  output: string;
}

export interface CvHistoryEntry {
  user_id: string;
  created_at: string;
  company: string;
  role: string;
  template: ResumeTemplate;
  language: string;
  job_id: string;
  artifact_type?: "tailored_cv" | "cover_letter" | "interview_answer" | "company_brief";
  ttl?: number;
}

export interface CvHistoryArtifact extends CvHistoryEntry {
  content?: string | Record<string, unknown>;
  question?: string;
}

export interface ResumeCheckSection {
  score: number;
  feedback: string;
  missing?: string[];
  suggestions?: string[];
  missing_keywords?: string[];
}

export interface ResumeCheckResult {
  overall_score: number;
  ats_score: number;
  sections: {
    skills_match: ResumeCheckSection;
    experience_relevance: ResumeCheckSection;
    impact_metrics: ResumeCheckSection;
    keywords: ResumeCheckSection;
  };
  top_strengths: string[];
  critical_gaps: string[];
  quick_wins: string[];
  summary: string;
}

export interface AtsCheckResult {
  ats_score: number;
  missing_keywords: string[];
  summary: string;
  structural_issues: string[];
}

export interface ExpandResult {
  suggested_skills: ResumeSkills;
  suggested_projects: (ResumeProject & { source?: string })[];
  notes: string;
}

export interface UpskillGap {
  skill: string;
  why: string;
  priority: "high" | "medium" | "low";
  resources: string[];
  estimated_hours: number;
}

export interface UpskillResult {
  gaps: UpskillGap[];
  summary: string;
}
