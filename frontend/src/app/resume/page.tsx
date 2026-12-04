"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { useRouter } from "next/navigation";
import Nav from "@/components/Nav";
import {
  api,
  type ResumeData,
  type ResumeTemplate,
  type ResumeCheckResult,
  type ResumeDraftSummary,
  type ResumeExperience,
  type ResumeEducation,
  type ResumeProject,
  type CvHistoryEntry,
  type CvHistoryArtifact,
  type AtsCheckResult,
  type ExpandResult,
  type ResumeSkills,
  type UpskillResult,
  type InterviewBrief,
} from "@/lib/api";

// ── Empty defaults ────────────────────────────────────────────────────────────

const EMPTY_RESUME: ResumeData = {
  name: "", email: "", phone: "", location: "",
  linkedin: "", github: "", website: "", summary: "",
  experience: [], education: [],
  skills: { languages: [], frameworks: [], tools: [], other: [] },
  projects: [], certifications: [],
};

const EMPTY_EXP: ResumeExperience = {
  title: "", company: "", location: "", start_date: "", end_date: "", bullets: [""],
};
const EMPTY_EDU: ResumeEducation = {
  degree: "", school: "", location: "", year: "", gpa: "",
};
// Company-evaluation research links. None of these sources has a free public
// API (Crunchbase/PitchBook/Sacra are paid-only; Glassdoor/Trustpilot/levels.fyi
// block scraping outright), so these are just pre-filled search links for the
// user to open and read themselves — no fetch, no scraping, matches the
// Company Brief feature's own "free, allowlisted sources only" design (see
// aws/lambdas/api/routers/jobs.py's _google_news). Google's site-search is used
// uniformly instead of guessing each site's own query-param syntax, since that
// works reliably regardless of how each site's internal search is built.
function companyResearchLinks(company: string): { label: string; url: string }[] {
  const q = encodeURIComponent(company);
  const siteSearch = (site: string, extra = "") =>
    `https://www.google.com/search?q=site:${site}+${q}${extra ? `+${encodeURIComponent(extra)}` : ""}`;
  return [
    { label: "Inforegister company data", url: siteSearch("inforegister.ee") },
    { label: "Trustpilot reviews", url: siteSearch("trustpilot.com") },
    { label: "Crunchbase profile", url: siteSearch("crunchbase.com") },
    { label: "Glassdoor reviews", url: siteSearch("glassdoor.com", "reviews") },
    { label: "levels.fyi salaries", url: siteSearch("levels.fyi") },
    { label: "Sacra research", url: siteSearch("sacra.com") },
    { label: "PitchBook profile", url: siteSearch("pitchbook.com") },
  ];
}

const EMPTY_PROJ: ResumeProject = {
  name: "", description: "", url: "", bullets: [""],
};

function hasProfessionalContent(resume: ResumeData) {
  const hasText = (value: string) => Boolean(value.trim());
  const hasListContent = (items: unknown[]) => items.some((item) => {
    if (typeof item === "string") return hasText(item);
    if (!item || typeof item !== "object") return false;
    return Object.values(item as Record<string, unknown>).some((value) =>
      typeof value === "string" ? hasText(value) : Array.isArray(value) && value.some((entry) => typeof entry === "string" && hasText(entry))
    );
  });
  return hasText(resume.summary)
    || hasListContent(resume.experience)
    || hasListContent(resume.education)
    || hasListContent(resume.projects)
    || hasListContent(resume.certifications)
    || Object.values(resume.skills).some((items) => items.some(hasText));
}

// ── Language options ─────────────────────────────────────────────────────────

const LANGUAGES = ["Original", "English", "Spanish", "Portuguese", "French", "German"];

// ── Template metadata ─────────────────────────────────────────────────────────

const TEMPLATES: { id: ResumeTemplate; label: string; desc: string; badge: string; output: string }[] = [
  {
    id: "typst-modern",
    label: "Modern",
    desc: "Clean two-column layout with blue section headers. Inspired by jxpeng98/Typst-CV-Resume.",
    badge: "Typst",
    output: "PDF",
  },
  {
    id: "typst-silver",
    label: "Silver Dev",
    desc: "Minimal, developer-focused layout. Compact and ATS-friendly. Based on silver-dev-cv.",
    badge: "Typst",
    output: "PDF",
  },
  {
    id: "latex-us",
    label: "US Tech",
    desc: "Classic US software engineering resume (Jake's Resume style). Best for FAANG applications.",
    badge: "LaTeX",
    output: ".tex",
  },
];

// ── Chip input ────────────────────────────────────────────────────────────────

function ChipInput({
  label, items, onChange,
}: { label: string; items: string[]; onChange: (v: string[]) => void }) {
  const [input, setInput] = useState("");
  const add = () => {
    const v = input.trim();
    if (v && !items.includes(v)) onChange([...items, v]);
    setInput("");
  };
  return (
    <div>
      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">{label}</label>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {items.map((item) => (
          <span key={item} className="flex items-center gap-1 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs px-2 py-0.5 rounded-full">
            {item}
            <button onClick={() => onChange(items.filter((i) => i !== item))} className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">×</button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
          placeholder={`Add ${label.toLowerCase()}...`}
          className="flex-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-2 py-1 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand"
        />
        <button onClick={add} className="px-3 py-1 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-sm rounded text-slate-700 dark:text-slate-300">+</button>
      </div>
    </div>
  );
}

// ── Text input helper ─────────────────────────────────────────────────────────

function Field({
  label, value, onChange, placeholder = "", multiline = false,
}: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  return (
    <div>
      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">{label}</label>
      {multiline ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={3}
          className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-none"
        />
      ) : (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand"
        />
      )}
    </div>
  );
}

function BriefList({ title, items }: { title: string; items: string[] }) {
  const usefulItems = items.filter(Boolean);
  if (usefulItems.length === 0) return null;
  return (
    <section className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">{title}</p>
      <ul className="space-y-2">
        {usefulItems.map((item, index) => <li key={`${title}-${index}`} className="text-sm text-slate-800 dark:text-slate-200 leading-6">{item}</li>)}
      </ul>
    </section>
  );
}

// ── Score ring ────────────────────────────────────────────────────────────────

function ScoreRing({ score, size = 80 }: { score: number; size?: number }) {
  const r = size / 2 - 6;
  const circ = 2 * Math.PI * r;
  const pct = score / 100;
  const color = score >= 75 ? "#22c55e" : score >= 50 ? "#f59e0b" : "#ef4444";
  return (
    <svg width={size} height={size}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#334155" strokeWidth={6} />
      <circle
        cx={size / 2} cy={size / 2} r={r} fill="none"
        stroke={color} strokeWidth={6}
        strokeDasharray={`${circ * pct} ${circ * (1 - pct)}`}
        strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x={size / 2} y={size / 2 + 5} textAnchor="middle" fill="white" fontSize={size / 4} fontWeight="bold">{score}</text>
    </svg>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────

type Tab = "builder" | "tailor" | "cover" | "checker" | "prep" | "brief" | "upskill" | "history";

// Identity of a draft's inputs, used to skip autosaves when nothing changed.
function draftKey(...parts: string[]): string {
  return parts.join("\u0001");
}

function DraftsPanel({
  kind, drafts, busyId, error, onContinue, onDelete,
}: {
  kind: "tailor" | "cover";
  drafts: ResumeDraftSummary[];
  busyId: string | null;
  error: string;
  onContinue: (draftId: string) => void;
  onDelete: (draftId: string) => void;
}) {
  const items = drafts.filter((d) => d.kind === kind);
  if (items.length === 0 && !error) return null;
  return (
    <section className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 space-y-3">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Borradores</p>
      {error && <p className="text-sm text-red-500">{error}</p>}
      <ul className="space-y-2">
        {items.map((d) => (
          <li key={d.draft_id} className="flex items-start justify-between gap-3 text-sm">
            <div className="min-w-0">
              <div className="font-medium text-slate-900 dark:text-white truncate">
                {d.role || "Sin rol"} · {d.company || "Sin empresa"}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {d.status === "done" ? "Generado" : d.status === "failed" ? `Falló: ${d.error}` : "Sin generar"}
                {" · "}
                {new Date(d.updated_at).toLocaleString()}
              </div>
            </div>
            <div className="flex gap-3 shrink-0">
              <button onClick={() => onContinue(d.draft_id)} disabled={busyId === d.draft_id} className="text-brand hover:underline text-xs">
                Continuar
              </button>
              <button onClick={() => onDelete(d.draft_id)} disabled={busyId === d.draft_id} className="text-slate-500 hover:text-red-500 text-xs">
                Borrar
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ResumePage() {
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => { if (!user) router.replace("/"); }, [user, router]);

  const [activeTab, setActiveTab] = useState<Tab>("builder");

  // Builder state
  const [step, setStep] = useState(1);
  const [resume, setResume] = useState<ResumeData>(EMPTY_RESUME);
  const [selectedTemplate, setSelectedTemplate] = useState<ResumeTemplate>("typst-modern");
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [driveUrl, setDriveUrl] = useState("");
  const [uploadMode, setUploadMode] = useState<"file" | "drive">("file");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Checker state
  const [checkJobDesc, setCheckJobDesc] = useState("");
  const [checkResult, setCheckResult] = useState<ResumeCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");

  // Tailor state
  const [tailorJobId, setTailorJobId] = useState<string | null>(null);
  const [tailorJobDesc, setTailorJobDesc] = useState("");
  const [tailorCompany, setTailorCompany] = useState("");
  const [tailorRole, setTailorRole] = useState("");
  const [tailoring, setTailoring] = useState(false);
  const [tailorError, setTailorError] = useState("");
  const [tailoredActive, setTailoredActive] = useState(false);
  const [tailorHiddenKeywords, setTailorHiddenKeywords] = useState(false);
  const [originalResume, setOriginalResume] = useState<ResumeData | null>(null);
  const [applicationAnswers, setApplicationAnswers] = useState<{ why_this_role: string; team_contribution: string } | null>(null);
  const [applicationAnswering, setApplicationAnswering] = useState(false);
  const [applicationAnswersError, setApplicationAnswersError] = useState("");

  // Language state
  const [selectedLanguage, setSelectedLanguage] = useState("Original");
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState("");
  const [translatedActive, setTranslatedActive] = useState(false);

  // ATS-on-PDF check state
  const [atsChecking, setAtsChecking] = useState(false);
  const [atsResult, setAtsResult] = useState<AtsCheckResult | null>(null);
  const [atsError, setAtsError] = useState("");

  // Expand (GitHub) state
  const [expanding, setExpanding] = useState(false);
  const [expandResult, setExpandResult] = useState<ExpandResult | null>(null);
  const [expandError, setExpandError] = useState("");
  const [expandSelectedSkills, setExpandSelectedSkills] = useState<Record<keyof ResumeSkills, string[]>>({
    languages: [], frameworks: [], tools: [], other: [],
  });
  const [expandSelectedProjects, setExpandSelectedProjects] = useState<number[]>([]);

  // Upskill state
  const [upskillJobDesc, setUpskillJobDesc] = useState("");
  const [upskilling, setUpskilling] = useState(false);
  const [upskillResult, setUpskillResult] = useState<UpskillResult | null>(null);
  const [upskillError, setUpskillError] = useState("");

  // Interview-prep answer state
  const [careerQuestion, setCareerQuestion] = useState("");
  const [careerJobDesc, setCareerJobDesc] = useState("");
  const [careerAnswer, setCareerAnswer] = useState("");
  const [careerAnswering, setCareerAnswering] = useState(false);
  const [careerAnswerError, setCareerAnswerError] = useState("");

  // Company and industry briefing state
  const [briefJobId, setBriefJobId] = useState<string | null>(null);
  const [interviewBrief, setInterviewBrief] = useState<InterviewBrief | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [briefError, setBriefError] = useState("");

  // CV History state
  const [historyCompany, setHistoryCompany] = useState("");
  const [historyRole, setHistoryRole] = useState("");
  const [historySaving, setHistorySaving] = useState(false);
  const [historySaved, setHistorySaved] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [cvHistory, setCvHistory] = useState<CvHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyListError, setHistoryListError] = useState("");
  const [downloadingEntry, setDownloadingEntry] = useState<string | null>(null);
  const [historyPreview, setHistoryPreview] = useState<CvHistoryArtifact | null>(null);
  const [historyPreviewLoading, setHistoryPreviewLoading] = useState<string | null>(null);

  // Cover letter state
  const [coverJobId, setCoverJobId] = useState<string | null>(null);
  const [coverJobDesc, setCoverJobDesc] = useState("");
  const [coverCompany, setCoverCompany] = useState("");
  const [coverRole, setCoverRole] = useState("");
  const [coverLetter, setCoverLetter] = useState("");
  const [coverGenerating, setCoverGenerating] = useState(false);
  const [coverDownloading, setCoverDownloading] = useState(false);
  const [coverError, setCoverError] = useState("");

  // ── Drafts: job text and attempts are saved, so a failed AI run can be resumed ──
  const [drafts, setDrafts] = useState<ResumeDraftSummary[]>([]);
  const [draftBusyId, setDraftBusyId] = useState<string | null>(null);
  const [draftsError, setDraftsError] = useState("");
  const tailorDraftIdRef = useRef<string | null>(null);
  const coverDraftIdRef = useRef<string | null>(null);
  const lastSavedRef = useRef<{ tailor: string; cover: string }>({ tailor: "", cover: "" });

  const refreshDrafts = async () => {
    try {
      setDrafts((await api.listResumeDrafts()).items);
    } catch {
      // The list is a convenience; generating still works without it.
    }
  };

  const saveDraftNow = async (
    kind: "tailor" | "cover", jobDescription: string, company: string, role: string, jobId: string | null,
  ) => {
    const ref = kind === "tailor" ? tailorDraftIdRef : coverDraftIdRef;
    if (!ref.current) ref.current = crypto.randomUUID();
    await api.saveResumeDraft(ref.current, {
      kind, job_description: jobDescription, company, role, job_id: jobId ?? undefined,
    });
    lastSavedRef.current[kind] = draftKey(jobDescription, company, role, jobId ?? "");
    return ref.current;
  };

  const continueDraft = async (draftId: string) => {
    setDraftBusyId(draftId);
    setDraftsError("");
    try {
      const d = await api.getResumeDraft(draftId);
      const key = draftKey(d.job_description, d.company, d.role, d.job_id);
      if (d.kind === "tailor") {
        tailorDraftIdRef.current = d.draft_id;
        lastSavedRef.current.tailor = key;
        setTailorJobId(d.job_id || null);
        setTailorJobDesc(d.job_description);
        setTailorCompany(d.company);
        setTailorRole(d.role);
        setActiveTab("tailor");
      } else {
        coverDraftIdRef.current = d.draft_id;
        lastSavedRef.current.cover = key;
        setCoverJobId(d.job_id || null);
        setCoverJobDesc(d.job_description);
        setCoverCompany(d.company);
        setCoverRole(d.role);
        setCoverLetter(d.status === "done" ? d.output : "");
        setActiveTab("cover");
      }
    } catch (e: unknown) {
      setDraftsError(e instanceof Error ? e.message : "No se pudo abrir el borrador");
    } finally {
      setDraftBusyId(null);
    }
  };

  const deleteDraft = async (draftId: string) => {
    if (!window.confirm("¿Borrar este borrador? No se puede deshacer.")) return;
    setDraftBusyId(draftId);
    setDraftsError("");
    try {
      await api.deleteResumeDraft(draftId);
      if (tailorDraftIdRef.current === draftId) tailorDraftIdRef.current = null;
      if (coverDraftIdRef.current === draftId) coverDraftIdRef.current = null;
      await refreshDrafts();
    } catch (e: unknown) {
      setDraftsError(e instanceof Error ? e.message : "No se pudo borrar el borrador");
    } finally {
      setDraftBusyId(null);
    }
  };

  useEffect(() => { refreshDrafts(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Autosave the tailor inputs after a short pause; skip when they match the last save.
  useEffect(() => {
    const jd = tailorJobDesc.trim();
    const co = tailorCompany.trim();
    const ro = tailorRole.trim();
    if (!jd && !co && !ro) return;
    if (draftKey(jd, co, ro, tailorJobId ?? "") === lastSavedRef.current.tailor) return;
    const timer = setTimeout(() => {
      saveDraftNow("tailor", jd, co, ro, tailorJobId).then(refreshDrafts).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [tailorJobDesc, tailorCompany, tailorRole, tailorJobId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Same autosave for the cover letter inputs.
  useEffect(() => {
    const jd = coverJobDesc.trim();
    const co = coverCompany.trim();
    const ro = coverRole.trim();
    if (!jd && !co && !ro) return;
    if (draftKey(jd, co, ro, coverJobId ?? "") === lastSavedRef.current.cover) return;
    const timer = setTimeout(() => {
      saveDraftNow("cover", jd, co, ro, coverJobId).then(refreshDrafts).catch(() => {});
    }, 1200);
    return () => clearTimeout(timer);
  }, [coverJobDesc, coverCompany, coverRole, coverJobId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load saved resume on mount
  useEffect(() => {
    api.getResume().then((saved) => {
      if (saved && Object.keys(saved).length > 0) {
        setResume({ ...EMPTY_RESUME, ...saved });
        setStep(2); // skip upload if already have data
      }
    }).catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const tailorId = params.get("tailor_job_id");
    const coverId = params.get("cover_job_id");
    const briefId = params.get("brief_job_id");
    const company = params.get("company");
    const role = params.get("role");
    if (company) setHistoryCompany(company);
    if (role) setHistoryRole(role);
    if (company) { setTailorCompany(company); setCoverCompany(company); }
    if (role) { setTailorRole(role); setCoverRole(role); }
    if (tailorId) {
      setTailorJobId(tailorId);
      setActiveTab("tailor");
    } else if (coverId) {
      setCoverJobId(coverId);
      setActiveTab("cover");
    } else if (briefId) {
      setBriefJobId(briefId);
      setActiveTab("brief");
    }
  }, []);

  // ── Cover letter ─────────────────────────────────────────────────────────────

  const handleGenerateCoverLetter = async () => {
    if (!coverJobId && !coverJobDesc.trim()) return;
    setCoverGenerating(true);
    setCoverError("");
    setCoverLetter("");
    try {
      const draftId = await saveDraftNow("cover", coverJobDesc.trim(), coverCompany.trim(), coverRole.trim(), coverJobId).catch(() => undefined);
      const { letter } = await api.generateCoverLetter({
        job_id: coverJobId ?? undefined,
        job_description: coverJobId ? undefined : coverJobDesc.trim(),
        company: coverCompany.trim() || undefined,
        role: coverRole.trim() || undefined,
        draft_id: draftId,
      });
      setCoverLetter(letter);
    } catch (e: unknown) {
      setCoverError(e instanceof Error ? e.message : "Could not generate cover letter");
    } finally {
      setCoverGenerating(false);
      refreshDrafts();
    }
  };

  const handleDownloadCoverLetter = async () => {
    if (!coverLetter.trim()) return;
    setCoverDownloading(true);
    setCoverError("");
    try {
      const blob = await api.downloadCoverLetter(resume, coverLetter, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cover-letter.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setCoverError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setCoverDownloading(false);
    }
  };

  // ── Tailor CV for a job posting ─────────────────────────────────────────────

  const handleTailor = async () => {
    if (!tailorJobId && !tailorJobDesc.trim()) return;
    if (!hasProfessionalContent(resume)) {
      setTailorError("Your saved resume appears incomplete. Go to Resume Builder, upload the original PDF again, review the extracted fields, and save it before tailoring.");
      return;
    }
    setTailoring(true);
    setTailorError("");
    try {
      const draftId = await saveDraftNow("tailor", tailorJobDesc.trim(), tailorCompany.trim(), tailorRole.trim(), tailorJobId).catch(() => undefined);
      const tailored = await api.tailorResume({
        job_id: tailorJobId ?? undefined,
        job_description: tailorJobId ? undefined : tailorJobDesc.trim(),
        company: tailorCompany.trim() || undefined,
        role: tailorRole.trim() || undefined,
        hidden_keywords: tailorHiddenKeywords || undefined,
        draft_id: draftId,
      });
      setOriginalResume(resume);
      setResume(tailored);
      setTailoredActive(true);
      setSelectedTemplate("typst-silver");
      setActiveTab("builder");
      setStep(3);
    } catch (e: unknown) {
      setTailorError(e instanceof Error ? e.message : "Could not tailor resume");
    } finally {
      setTailoring(false);
      refreshDrafts();
    }
  };

  const handlePrepareApplicationAnswers = async () => {
    if (!tailorJobId && !tailorJobDesc.trim()) return;
    if (!hasProfessionalContent(resume)) {
      setApplicationAnswersError("Your saved resume appears incomplete. Upload, review, and save your resume before preparing application answers.");
      return;
    }
    setApplicationAnswering(true);
    setApplicationAnswersError("");
    try {
      const answers = await api.prepareApplicationAnswers({
        job_id: tailorJobId ?? undefined,
        job_description: tailorJobId ? undefined : tailorJobDesc.trim(),
        company: tailorCompany.trim() || undefined,
        role: tailorRole.trim() || undefined,
      });
      setApplicationAnswers(answers);
    } catch (e: unknown) {
      setApplicationAnswersError(e instanceof Error ? e.message : "Could not prepare application answers");
    } finally {
      setApplicationAnswering(false);
    }
  };

  const handleCareerQuestion = async () => {
    if (!careerQuestion.trim()) return;
    setCareerAnswering(true);
    setCareerAnswerError("");
    setCareerAnswer("");
    try {
      const { answer } = await api.answerCareerQuestion({
        question: careerQuestion.trim(),
        job_description: careerJobDesc.trim() || undefined,
      });
      setCareerAnswer(answer);
    } catch (e: unknown) {
      setCareerAnswerError(e instanceof Error ? e.message : "Could not prepare an answer");
    } finally {
      setCareerAnswering(false);
    }
  };

  const handleInterviewBrief = async () => {
    if (!briefJobId) return;
    setBriefLoading(true);
    setBriefError("");
    try {
      setInterviewBrief(await api.createInterviewBrief(briefJobId));
    } catch (e: unknown) {
      setBriefError(e instanceof Error ? e.message : "Could not prepare the company brief");
    } finally {
      setBriefLoading(false);
    }
  };

  const handleDiscardTailored = () => {
    if (originalResume) setResume(originalResume);
    setTailoredActive(false);
    setTranslatedActive(false);
    setOriginalResume(null);
  };

  const handleContinueToDownload = async () => {
    if (selectedLanguage === "Original") {
      setStep(4);
      return;
    }
    setTranslating(true);
    setTranslateError("");
    try {
      const translated = await api.translateResume(selectedLanguage);
      if (!tailoredActive && !translatedActive) setOriginalResume(resume);
      setResume(translated);
      setTranslatedActive(true);
      setStep(4);
    } catch (e: unknown) {
      setTranslateError(e instanceof Error ? e.message : "Could not translate resume");
    } finally {
      setTranslating(false);
    }
  };

  const availableTemplates = tailoredActive
    ? TEMPLATES.filter((t) => t.id === "typst-silver" || t.id === "latex-us")
    : TEMPLATES;

  // ── ATS check on the compiled PDF ────────────────────────────────────────────

  const handleAtsCheck = async () => {
    setAtsChecking(true);
    setAtsError("");
    setAtsResult(null);
    try {
      const result = await api.atsCheck({
        template: selectedTemplate,
        job_id: tailorJobId ?? undefined,
      });
      setAtsResult(result);
    } catch (e: unknown) {
      setAtsError(e instanceof Error ? e.message : "Could not run ATS check");
    } finally {
      setAtsChecking(false);
    }
  };

  // ── Expand from GitHub ───────────────────────────────────────────────────────

  const handleExpand = async () => {
    setExpanding(true);
    setExpandError("");
    setExpandResult(null);
    try {
      const result = await api.expandProfile();
      setExpandResult(result);
      // default: everything suggested starts selected
      setExpandSelectedSkills({
        languages: [...result.suggested_skills.languages],
        frameworks: [...result.suggested_skills.frameworks],
        tools: [...result.suggested_skills.tools],
        other: [...result.suggested_skills.other],
      });
      setExpandSelectedProjects(result.suggested_projects.map((_, i) => i));
    } catch (e: unknown) {
      setExpandError(e instanceof Error ? e.message : "Could not expand profile");
    } finally {
      setExpanding(false);
    }
  };

  const toggleExpandSkill = (category: keyof ResumeSkills, skill: string) => {
    setExpandSelectedSkills((prev) => {
      const current = prev[category];
      const next = current.includes(skill) ? current.filter((s) => s !== skill) : [...current, skill];
      return { ...prev, [category]: next };
    });
  };

  const toggleExpandProject = (index: number) => {
    setExpandSelectedProjects((prev) => prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]);
  };

  const handleMergeExpand = () => {
    if (!expandResult) return;
    setResume((r) => {
      const mergeUnique = (existing: string[], additions: string[]) =>
        [...existing, ...additions.filter((a) => !existing.includes(a))];
      return {
        ...r,
        skills: {
          languages: mergeUnique(r.skills.languages, expandSelectedSkills.languages),
          frameworks: mergeUnique(r.skills.frameworks, expandSelectedSkills.frameworks),
          tools: mergeUnique(r.skills.tools, expandSelectedSkills.tools),
          other: mergeUnique(r.skills.other, expandSelectedSkills.other),
        },
        projects: [
          ...r.projects,
          ...expandResult.suggested_projects
            .filter((_, i) => expandSelectedProjects.includes(i))
            .map(({ source, ...p }) => { void source; return p; }),
        ],
      };
    });
    setExpandResult(null);
  };

  // ── Upskill ──────────────────────────────────────────────────────────────────

  const handleUpskill = async () => {
    setUpskilling(true);
    setUpskillError("");
    setUpskillResult(null);
    try {
      const result = await api.upskill({ job_description: upskillJobDesc.trim() || undefined });
      setUpskillResult(result);
    } catch (e: unknown) {
      setUpskillError(e instanceof Error ? e.message : "Could not analyze skill gaps");
    } finally {
      setUpskilling(false);
    }
  };

  // ── CV History ───────────────────────────────────────────────────────────────

  const loadCvHistory = async () => {
    setHistoryLoading(true);
    setHistoryListError("");
    try {
      const items = await api.getCvHistory();
      setCvHistory(items);
    } catch (e: unknown) {
      setHistoryListError(e instanceof Error ? e.message : "Could not load CV history");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSaveToHistory = async () => {
    if (!historyCompany.trim() || !historyRole.trim()) return;
    setHistorySaving(true);
    setHistoryError("");
    setHistorySaved(false);
    try {
      await api.saveCvHistory({
        company: historyCompany.trim(),
        role: historyRole.trim(),
        template: selectedTemplate,
        language: selectedLanguage,
        job_id: tailorJobId ?? undefined,
        resume,
      });
      setHistorySaved(true);
    } catch (e: unknown) {
      setHistoryError(e instanceof Error ? e.message : "Could not save to history");
    } finally {
      setHistorySaving(false);
    }
  };

  const handleDownloadHistoryEntry = async (entry: CvHistoryEntry) => {
    setDownloadingEntry(entry.created_at);
    try {
      const blob = await api.downloadCvHistory(entry.created_at);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = entry.template === "latex-us" ? "resume.tex" : "resume.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setHistoryListError(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloadingEntry(null);
    }
  };

  const handleDeleteHistoryEntry = async (created_at: string) => {
    try {
      await api.deleteCvHistory(created_at);
      setCvHistory((items) => items.filter((i) => i.created_at !== created_at));
      if (historyPreview?.created_at === created_at) setHistoryPreview(null);
    } catch (e: unknown) {
      setHistoryListError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const handleOpenHistoryEntry = async (entry: CvHistoryEntry) => {
    setHistoryPreviewLoading(entry.created_at);
    setHistoryListError("");
    try {
      setHistoryPreview(await api.getCvHistoryItem(entry.created_at));
    } catch (e: unknown) {
      setHistoryListError(e instanceof Error ? e.message : "Could not open saved material");
    } finally {
      setHistoryPreviewLoading(null);
    }
  };

  // ── Step 1: Upload ──────────────────────────────────────────────────────────

  const handleFileUpload = useCallback(async (file: File) => {
    setUploading(true);
    setError("");
    try {
      const parsed = await api.parseResumeFile(file);
      setResume({ ...EMPTY_RESUME, ...parsed });
      setStep(2);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  }, []);

  const handleDriveUpload = async () => {
    if (!driveUrl.trim()) return;
    setUploading(true);
    setError("");
    try {
      const parsed = await api.parseResumeDriveUrl(driveUrl.trim());
      setResume({ ...EMPTY_RESUME, ...parsed });
      setStep(2);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Could not fetch from Google Drive");
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) handleFileUpload(file);
  };

  // ── Resume field helpers ────────────────────────────────────────────────────

  const setField = (key: keyof ResumeData, value: unknown) =>
    setResume((r) => ({ ...r, [key]: value }));

  const setSkill = (key: keyof typeof resume.skills, value: string[]) =>
    setResume((r) => ({ ...r, skills: { ...r.skills, [key]: value } }));

  // ── Step 4: Generate ────────────────────────────────────────────────────────

  const handleGenerate = async () => {
    setGenerating(true);
    setError("");
    try {
      const blob = await api.generateResume(resume, selectedTemplate, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = selectedTemplate === "latex-us" ? "resume.tex" : "resume.pdf";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Generation failed");
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveAndContinue = async () => {
    setSaving(true);
    try {
      await api.saveResume(resume);
    } catch {
      // non-fatal
    } finally {
      setSaving(false);
    }
    setStep(3);
  };

  // ── Resume Checker ──────────────────────────────────────────────────────────

  const handleCheck = async () => {
    if (!checkJobDesc.trim()) return;
    setChecking(true);
    setCheckError("");
    setCheckResult(null);
    try {
      const result = await api.checkResume({ job_description: checkJobDesc });
      setCheckResult(result);
    } catch (e: unknown) {
      setCheckError(e instanceof Error ? e.message : "Check failed");
    } finally {
      setChecking(false);
    }
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <>
      <Nav />
      <div className="max-w-3xl mx-auto px-4 py-8">
      {/* Tab switcher */}
      <div className="flex flex-wrap gap-1 mb-8 bg-slate-100/50 dark:bg-slate-800/50 p-1 rounded-lg">
        {(["builder", "tailor", "cover", "checker", "prep", "brief", "upskill", "history"] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => { setActiveTab(t); if (t === "history") loadCvHistory(); }}
            className={`px-5 py-2 rounded-md text-sm font-medium transition-colors capitalize ${
              activeTab === t ? "bg-brand text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            {t === "builder" ? "Resume Builder" : t === "tailor" ? "Tailor CV" : t === "cover" ? "Cover Letter" : t === "checker" ? "Resume Checker" : t === "prep" ? "Interview Prep" : t === "brief" ? "Company Brief" : t === "upskill" ? "Upskill" : "History"}
          </button>
        ))}
      </div>

      {activeTab === "builder" && (
        <>
          {/* Progress bar */}
          <div className="flex items-center gap-2 mb-8">
            {[1, 2, 3, 4].map((s) => (
              <div key={s} className="flex items-center gap-2">
                <button
                  onClick={() => step > s && setStep(s)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold transition-colors ${
                    step === s
                      ? "bg-brand text-white"
                      : step > s
                      ? "bg-green-600 text-white cursor-pointer"
                      : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400"
                  }`}
                >
                  {step > s ? "✓" : s}
                </button>
                {s < 4 && <div className={`flex-1 h-0.5 w-12 ${step > s ? "bg-green-600" : "bg-slate-200 dark:bg-slate-700"}`} />}
              </div>
            ))}
            <div className="ml-2 text-sm text-slate-600 dark:text-slate-400">
              {["Upload", "Edit", "Template", "Download"][step - 1]}
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-900/40 border border-red-700 rounded text-red-300 text-sm">{error}</div>
          )}

          {/* Step 1 — Upload */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <h2 className="text-xl font-semibold mb-1">Import your CV</h2>
                <p className="text-slate-600 dark:text-slate-400 text-sm">Upload a PDF or DOCX and Claude will extract your data automatically.</p>
              </div>

              <div className="flex gap-2 mb-4">
                {(["file", "drive"] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setUploadMode(m)}
                    className={`px-4 py-1.5 rounded-full text-sm transition-colors ${
                      uploadMode === m ? "bg-slate-300 dark:bg-slate-600 text-slate-900 dark:text-white" : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    {m === "file" ? "File upload" : "Google Drive"}
                  </button>
                ))}
              </div>

              {uploadMode === "file" ? (
                <div
                  onDrop={handleDrop}
                  onDragOver={(e) => e.preventDefault()}
                  onClick={() => fileRef.current?.click()}
                  className="border-2 border-dashed border-slate-300 dark:border-slate-600 hover:border-brand rounded-xl p-12 text-center cursor-pointer transition-colors"
                >
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".pdf,.doc,.docx"
                    className="hidden"
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFileUpload(f); }}
                  />
                  {uploading ? (
                    <p className="text-slate-600 dark:text-slate-400">Parsing with Claude...</p>
                  ) : (
                    <>
                      <div className="text-4xl mb-3">📄</div>
                      <p className="text-slate-900 dark:text-white font-medium">Drop your CV here or click to browse</p>
                      <p className="text-slate-500 text-sm mt-1">PDF or DOCX</p>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-400">Paste a Google Drive share link (set access to "Anyone with the link").</p>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={driveUrl}
                      onChange={(e) => setDriveUrl(e.target.value)}
                      placeholder="https://drive.google.com/file/d/..."
                      className="flex-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand"
                    />
                    <button
                      onClick={handleDriveUpload}
                      disabled={uploading || !driveUrl.trim()}
                      className="px-4 py-2 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm rounded font-medium"
                    >
                      {uploading ? "Importing..." : "Import"}
                    </button>
                  </div>
                </div>
              )}

              <div className="text-center text-slate-500 text-sm">or</div>
              <button
                onClick={() => setStep(2)}
                className="w-full py-2.5 border border-slate-300 dark:border-slate-600 hover:border-slate-400 rounded-lg text-slate-700 dark:text-slate-300 text-sm transition-colors"
              >
                Start from scratch
              </button>
            </div>
          )}

          {/* Step 2 — Edit */}
          {step === 2 && (
            <div className="space-y-8">
              <h2 className="text-xl font-semibold">Review & edit your resume</h2>

              {/* Personal Info */}
              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Personal Information</h3>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Full Name" value={resume.name} onChange={(v) => setField("name", v)} />
                  <Field label="Email" value={resume.email} onChange={(v) => setField("email", v)} />
                  <Field label="Phone" value={resume.phone} onChange={(v) => setField("phone", v)} />
                  <Field label="Location" value={resume.location} onChange={(v) => setField("location", v)} />
                  <Field label="LinkedIn" value={resume.linkedin} onChange={(v) => setField("linkedin", v)} placeholder="linkedin.com/in/handle" />
                  <Field label="GitHub" value={resume.github} onChange={(v) => setField("github", v)} placeholder="github.com/handle" />
                  <div className="col-span-2">
                    <Field label="Website" value={resume.website} onChange={(v) => setField("website", v)} placeholder="yoursite.dev" />
                  </div>
                </div>
                <Field label="Professional Summary" value={resume.summary} onChange={(v) => setField("summary", v)} multiline placeholder="2-3 sentences about your expertise and goals..." />
              </section>

              {/* Experience */}
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Experience</h3>
                  <button
                    onClick={() => setField("experience", [...resume.experience, { ...EMPTY_EXP }])}
                    className="text-xs text-brand hover:underline"
                  >
                    + Add position
                  </button>
                </div>
                {resume.experience.map((exp, i) => (
                  <div key={i} className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3">
                    <div className="flex justify-between">
                      <span className="text-xs text-slate-500">Position {i + 1}</span>
                      <button
                        onClick={() => setField("experience", resume.experience.filter((_, j) => j !== i))}
                        className="text-xs text-red-400 hover:text-red-300"
                      >
                        Remove
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Job Title" value={exp.title} onChange={(v) => {
                        const updated = [...resume.experience]; updated[i] = { ...exp, title: v }; setField("experience", updated);
                      }} />
                      <Field label="Company" value={exp.company} onChange={(v) => {
                        const updated = [...resume.experience]; updated[i] = { ...exp, company: v }; setField("experience", updated);
                      }} />
                      <Field label="Location" value={exp.location} onChange={(v) => {
                        const updated = [...resume.experience]; updated[i] = { ...exp, location: v }; setField("experience", updated);
                      }} />
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Start" value={exp.start_date} onChange={(v) => {
                          const updated = [...resume.experience]; updated[i] = { ...exp, start_date: v }; setField("experience", updated);
                        }} placeholder="Jan 2020" />
                        <Field label="End" value={exp.end_date} onChange={(v) => {
                          const updated = [...resume.experience]; updated[i] = { ...exp, end_date: v }; setField("experience", updated);
                        }} placeholder="Present" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Bullets (one per line)</label>
                      <textarea
                        value={exp.bullets.join("\n")}
                        onChange={(e) => {
                          const updated = [...resume.experience];
                          updated[i] = { ...exp, bullets: e.target.value.split("\n") };
                          setField("experience", updated);
                        }}
                        rows={4}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-none font-mono"
                        placeholder="Led team of 5 engineers to deliver X feature&#10;Reduced API latency by 40% via caching"
                      />
                    </div>
                  </div>
                ))}
              </section>

              {/* Education */}
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Education</h3>
                  <button
                    onClick={() => setField("education", [...resume.education, { ...EMPTY_EDU }])}
                    className="text-xs text-brand hover:underline"
                  >
                    + Add education
                  </button>
                </div>
                {resume.education.map((ed, i) => (
                  <div key={i} className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3">
                    <div className="flex justify-between">
                      <span className="text-xs text-slate-500">Education {i + 1}</span>
                      <button onClick={() => setField("education", resume.education.filter((_, j) => j !== i))} className="text-xs text-red-400 hover:text-red-300">Remove</button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Degree" value={ed.degree} onChange={(v) => { const u = [...resume.education]; u[i] = { ...ed, degree: v }; setField("education", u); }} placeholder="B.S. Computer Science" />
                      <Field label="School" value={ed.school} onChange={(v) => { const u = [...resume.education]; u[i] = { ...ed, school: v }; setField("education", u); }} />
                      <Field label="Location" value={ed.location} onChange={(v) => { const u = [...resume.education]; u[i] = { ...ed, location: v }; setField("education", u); }} />
                      <div className="grid grid-cols-2 gap-2">
                        <Field label="Year" value={ed.year} onChange={(v) => { const u = [...resume.education]; u[i] = { ...ed, year: v }; setField("education", u); }} placeholder="2020" />
                        <Field label="GPA" value={ed.gpa} onChange={(v) => { const u = [...resume.education]; u[i] = { ...ed, gpa: v }; setField("education", u); }} placeholder="3.8" />
                      </div>
                    </div>
                  </div>
                ))}
              </section>

              {/* Expand from GitHub */}
              <section className="space-y-3">
                <button
                  onClick={handleExpand}
                  disabled={expanding}
                  className="text-sm text-brand hover:underline disabled:opacity-50"
                >
                  {expanding ? "Scanning GitHub..." : "✨ Expand from GitHub"}
                </button>
                <p className="text-xs text-slate-500">Scans your public repos for skills/projects not already listed here. Nothing is added automatically — you pick what to merge.</p>
                {expandError && <p className="text-red-500 dark:text-red-400 text-sm">{expandError}</p>}
                {expandResult && (
                  <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3">
                    <p className="text-xs text-slate-500">{expandResult.notes}</p>
                    {(["languages", "frameworks", "tools", "other"] as const).map((cat) =>
                      expandResult.suggested_skills[cat].length > 0 && (
                        <div key={cat}>
                          <p className="text-xs font-medium text-slate-700 dark:text-slate-300 capitalize mb-1">{cat}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {expandResult.suggested_skills[cat].map((skill) => (
                              <button
                                key={skill}
                                onClick={() => toggleExpandSkill(cat, skill)}
                                className={`text-xs px-2 py-0.5 rounded-full border ${
                                  expandSelectedSkills[cat].includes(skill)
                                    ? "bg-brand/20 border-brand text-brand"
                                    : "border-slate-300 dark:border-slate-600 text-slate-500"
                                }`}
                              >
                                {skill}
                              </button>
                            ))}
                          </div>
                        </div>
                      )
                    )}
                    {expandResult.suggested_projects.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Projects</p>
                        {expandResult.suggested_projects.map((p, i) => (
                          <label key={i} className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={expandSelectedProjects.includes(i)}
                              onChange={() => toggleExpandProject(i)}
                              className="mt-0.5"
                            />
                            <span><strong className="text-slate-800 dark:text-slate-200">{p.name}</strong> — {p.description}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    <button
                      onClick={handleMergeExpand}
                      className="px-3 py-1.5 bg-brand hover:bg-brand/90 text-white text-xs font-medium rounded-lg"
                    >
                      Merge selected into resume
                    </button>
                  </div>
                )}
              </section>

              {/* Skills */}
              <section className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Skills</h3>
                <div className="grid grid-cols-2 gap-4">
                  <ChipInput label="Programming Languages" items={resume.skills.languages} onChange={(v) => setSkill("languages", v)} />
                  <ChipInput label="Frameworks & Libraries" items={resume.skills.frameworks} onChange={(v) => setSkill("frameworks", v)} />
                  <ChipInput label="Tools & Platforms" items={resume.skills.tools} onChange={(v) => setSkill("tools", v)} />
                  <ChipInput label="Other" items={resume.skills.other} onChange={(v) => setSkill("other", v)} />
                </div>
              </section>

              {/* Projects */}
              <section className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Projects</h3>
                  <button onClick={() => setField("projects", [...resume.projects, { ...EMPTY_PROJ }])} className="text-xs text-brand hover:underline">+ Add project</button>
                </div>
                {resume.projects.map((p, i) => (
                  <div key={i} className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3">
                    <div className="flex justify-between">
                      <span className="text-xs text-slate-500">Project {i + 1}</span>
                      <button onClick={() => setField("projects", resume.projects.filter((_, j) => j !== i))} className="text-xs text-red-400 hover:text-red-300">Remove</button>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Name" value={p.name} onChange={(v) => { const u = [...resume.projects]; u[i] = { ...p, name: v }; setField("projects", u); }} />
                      <Field label="URL" value={p.url} onChange={(v) => { const u = [...resume.projects]; u[i] = { ...p, url: v }; setField("projects", u); }} placeholder="github.com/user/repo" />
                      <div className="col-span-2">
                        <Field label="Description" value={p.description} onChange={(v) => { const u = [...resume.projects]; u[i] = { ...p, description: v }; setField("projects", u); }} />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Bullets (one per line)</label>
                      <textarea
                        value={p.bullets.join("\n")}
                        onChange={(e) => { const u = [...resume.projects]; u[i] = { ...p, bullets: e.target.value.split("\n") }; setField("projects", u); }}
                        rows={3}
                        className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-none font-mono"
                      />
                    </div>
                  </div>
                ))}
              </section>

              {/* Certifications */}
              <section className="space-y-4">
                <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wide">Certifications</h3>
                <ChipInput label="Certifications" items={resume.certifications} onChange={(v) => setField("certifications", v)} />
              </section>

              <div className="flex justify-between pt-4">
                <button onClick={() => setStep(1)} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">← Back</button>
                <button
                  onClick={handleSaveAndContinue}
                  disabled={saving}
                  className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg"
                >
                  {saving ? "Saving..." : "Save & choose template →"}
                </button>
              </div>
            </div>
          )}

          {/* Step 3 — Template selection */}
          {step === 3 && (
            <div className="space-y-6">
              {(tailoredActive || translatedActive) && (
                <div className="flex items-center justify-between gap-3 p-3 bg-brand/10 border border-brand/40 rounded-lg text-sm">
                  <span className="text-slate-800 dark:text-slate-200">🎯 This is a modified version — not saved to your profile.</span>
                  <button onClick={handleDiscardTailored} className="text-brand hover:underline whitespace-nowrap">
                    Discard & restore original
                  </button>
                </div>
              )}
              <h2 className="text-xl font-semibold">Choose a template</h2>
              <div className="grid gap-4">
                {availableTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    onClick={() => setSelectedTemplate(tpl.id)}
                    className={`text-left p-5 rounded-xl border-2 transition-all ${
                      selectedTemplate === tpl.id
                        ? "border-brand bg-brand/10"
                        : "border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500"
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-semibold text-slate-900 dark:text-white">{tpl.label}</span>
                          <span className="text-xs bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-full">{tpl.badge}</span>
                          <span className="text-xs bg-green-900/60 text-green-400 px-2 py-0.5 rounded-full">↓ {tpl.output}</span>
                        </div>
                        <p className="text-sm text-slate-600 dark:text-slate-400">{tpl.desc}</p>
                      </div>
                      <div className={`w-5 h-5 rounded-full border-2 mt-0.5 flex-shrink-0 ${
                        selectedTemplate === tpl.id ? "border-brand bg-brand" : "border-slate-400 dark:border-slate-500"
                      }`} />
                    </div>
                    {tpl.id === "latex-us" && (
                      <p className="text-xs text-amber-400 mt-2">
                        Downloads a .tex file — open in Overleaf or compile locally with pdflatex.
                      </p>
                    )}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">Language</label>
                <select
                  value={selectedLanguage}
                  onChange={(e) => setSelectedLanguage(e.target.value)}
                  className="w-full sm:w-64 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded px-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-brand"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l} value={l}>{l === "Original" ? "Original (no translation)" : l}</option>
                  ))}
                </select>
                {selectedLanguage !== "Original" && (
                  <p className="text-xs text-slate-500 mt-1">Claude translates your saved resume into {selectedLanguage} — names, contact info, and tech/tool names stay as-is.</p>
                )}
              </div>

              {translateError && (
                <div className="p-3 bg-red-900/40 border border-red-700 rounded text-red-300 text-sm">{translateError}</div>
              )}

              {(selectedTemplate === "typst-modern" || selectedTemplate === "typst-silver") && (
                <div className="border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-3">
                  <button
                    onClick={handleAtsCheck}
                    disabled={atsChecking}
                    className="text-sm text-brand hover:underline disabled:opacity-50"
                  >
                    {atsChecking ? "Compiling & checking..." : "🔍 Check ATS-readability of compiled PDF"}
                  </button>
                  <p className="text-xs text-slate-500">Compiles the PDF and inspects the actual extracted text layer — catches rendering issues the raw data check can't see.</p>
                  {atsError && <p className="text-red-500 dark:text-red-400 text-sm">{atsError}</p>}
                  {atsResult && (
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                      <p className="text-sm font-medium text-slate-900 dark:text-white">ATS score: {atsResult.ats_score}/100</p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">{atsResult.summary}</p>
                      {atsResult.structural_issues.length > 0 && (
                        <div>
                          <p className="text-xs font-medium text-amber-600 dark:text-amber-400">Structural issues:</p>
                          <ul className="list-disc list-inside text-xs text-slate-600 dark:text-slate-400">
                            {atsResult.structural_issues.map((issue, i) => <li key={i}>{issue}</li>)}
                          </ul>
                        </div>
                      )}
                      {atsResult.missing_keywords.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {atsResult.missing_keywords.map((k) => (
                            <span key={k} className="text-xs bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded">{k}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex justify-between">
                <button onClick={() => setStep(2)} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">← Back</button>
                <button
                  onClick={handleContinueToDownload}
                  disabled={translating}
                  className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg"
                >
                  {translating ? "Translating..." : "Continue →"}
                </button>
              </div>
            </div>
          )}

          {/* Step 4 — Download */}
          {step === 4 && (
            <div className="space-y-6">
              {(tailoredActive || translatedActive) && (
                <div className="flex items-center justify-between gap-3 p-3 bg-brand/10 border border-brand/40 rounded-lg text-sm">
                  <span className="text-slate-800 dark:text-slate-200">🎯 This is a modified version — not saved to your profile.</span>
                  <button onClick={handleDiscardTailored} className="text-brand hover:underline whitespace-nowrap">
                    Discard & restore original
                  </button>
                </div>
              )}
              <h2 className="text-xl font-semibold">Download your resume</h2>
              <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-6 text-center space-y-4">
                <div className="text-5xl">
                  {selectedTemplate === "latex-us" ? "📄" : "📑"}
                </div>
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {TEMPLATES.find((t) => t.id === selectedTemplate)?.label} template
                  </p>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                    {selectedTemplate === "latex-us"
                      ? "A .tex file ready to compile in Overleaf or with pdflatex"
                      : "A PDF compiled with Typst — opens in any PDF viewer"}
                  </p>
                </div>
                <button
                  onClick={handleGenerate}
                  disabled={generating}
                  className="px-8 py-3 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white font-semibold rounded-lg transition-colors"
                >
                  {generating ? "Compiling..." : `Download ${selectedTemplate === "latex-us" ? ".tex" : "PDF"}`}
                </button>
                {selectedTemplate === "latex-us" && (
                  <div className="pt-2">
                    <a
                      href="https://www.overleaf.com/latex/templates"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-brand hover:underline"
                    >
                      Open Overleaf to compile →
                    </a>
                  </div>
                )}
              </div>

              <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Save to History</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Keep a record of which company/role this version was for, so you can find and re-download it later.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Company" value={historyCompany} onChange={setHistoryCompany} placeholder="Acme Corp" />
                  <Field label="Role" value={historyRole} onChange={setHistoryRole} placeholder="Senior Software Engineer" />
                </div>
                {historyError && <p className="text-red-500 dark:text-red-400 text-sm">{historyError}</p>}
                {historySaved && <p className="text-green-600 dark:text-green-400 text-sm">Saved ✓</p>}
                <button
                  onClick={handleSaveToHistory}
                  disabled={historySaving || !historyCompany.trim() || !historyRole.trim()}
                  className="px-4 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 disabled:opacity-50 text-slate-900 dark:text-white text-sm font-medium rounded-lg"
                >
                  {historySaving ? "Saving..." : "Save to History"}
                </button>
              </div>

              <div className="flex justify-between">
                <button onClick={() => setStep(3)} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">← Change template</button>
                <button
                  onClick={() => { setStep(2); }}
                  className="px-4 py-2 text-sm text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Edit resume →
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Tailor CV ──────────────────────────────────────────────────────── */}
      {activeTab === "tailor" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-1">Tailor your CV for a job</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Claude rewrites your saved resume's summary and reorders/emphasizes your existing bullets and skills
              to match this job — it never invents experience, employers, or metrics that aren't already in your
              resume. Output as Typst (Silver Dev) or LaTeX.
            </p>
          </div>

          {tailorJobId ? (
            <div className="p-3 bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-300 flex items-center justify-between gap-3">
              <span>Tailoring for the job you selected from your job feed.</span>
              <button
                onClick={() => setTailorJobId(null)}
                className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
              >
                Paste a description instead
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">Job Description</label>
              <textarea
                value={tailorJobDesc}
                onChange={(e) => setTailorJobDesc(e.target.value)}
                rows={8}
                placeholder="Paste the full job description here..."
                className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Company (for history)" value={tailorCompany} onChange={setTailorCompany} placeholder="e.g. dLocal" />
                <Field label="Role (for history)" value={tailorRole} onChange={setTailorRole} placeholder="e.g. Cloud Architect" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Optional, but it keeps this material grouped under the right company in Career history.</p>
            </div>
          )}

          <label className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={tailorHiddenKeywords}
              onChange={(e) => setTailorHiddenKeywords(e.target.checked)}
              className="mt-1"
            />
            <span>
              Add hidden ATS keywords
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                Adds the technologies from this posting that already appear in your resume as invisible white text.
                Readers won't see them; ATS parsers will. Review the PDF before sending it.
              </span>
            </span>
          </label>

          <DraftsPanel
            kind="tailor"
            drafts={drafts}
            busyId={draftBusyId}
            error={draftsError}
            onContinue={continueDraft}
            onDelete={deleteDraft}
          />

          {tailorError && (
            <div className="p-3 bg-red-900/40 border border-red-700 rounded text-red-300 text-sm">{tailorError}</div>
          )}

          <button
            onClick={handleTailor}
            disabled={tailoring || (!tailorJobId && !tailorJobDesc.trim())}
            className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg w-full"
          >
            {tailoring ? "Tailoring with Claude..." : "Generate tailored CV →"}
          </button>

          <section className="border border-slate-200 dark:border-slate-700 rounded-xl p-5 space-y-4 bg-slate-50/60 dark:bg-slate-800/30">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Application prep</p>
              <h3 className="font-semibold text-slate-900 dark:text-white mt-1">Prepare the two questions you will almost always get</h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Drafts are grounded in your CV and this job description, editable, and saved automatically in Career history.</p>
            </div>
            {applicationAnswersError && <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 rounded text-red-700 dark:text-red-300 text-sm">{applicationAnswersError}</div>}
            <button
              onClick={handlePrepareApplicationAnswers}
              disabled={applicationAnswering || (!tailorJobId && !tailorJobDesc.trim())}
              className="px-5 py-2.5 bg-slate-900 dark:bg-white hover:bg-slate-700 dark:hover:bg-slate-200 disabled:opacity-50 text-white dark:text-slate-900 text-sm font-medium rounded-lg"
            >
              {applicationAnswering ? "Preparing your answers..." : "Prepare application answers →"}
            </button>
            {applicationAnswers && (
              <div className="space-y-4 pt-1">
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">Why do you want to work here and in this role?</label>
                  <textarea value={applicationAnswers.why_this_role} onChange={(e) => setApplicationAnswers((answers) => answers ? { ...answers, why_this_role: e.target.value } : answers)} rows={7} className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white resize-y" />
                </div>
                <div className="space-y-2">
                  <label className="block text-sm font-medium text-slate-800 dark:text-slate-200">What can you contribute to the team?</label>
                  <textarea value={applicationAnswers.team_contribution} onChange={(e) => setApplicationAnswers((answers) => answers ? { ...answers, team_contribution: e.target.value } : answers)} rows={7} className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white resize-y" />
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── Cover Letter ───────────────────────────────────────────────────── */}
      {activeTab === "cover" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-1">Cover letter for a job</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Claude writes a letter grounded only in your saved resume — no invented employers, projects, or
              metrics — referencing 2-3 concrete things that map to what the job asks for.
            </p>
          </div>

          {coverJobId ? (
            <div className="p-3 bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-300 flex items-center justify-between gap-3">
              <span>Writing for the job you selected from your job feed.</span>
              <button
                onClick={() => setCoverJobId(null)}
                className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
              >
                Paste a description instead
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">Job Description</label>
              <textarea
                value={coverJobDesc}
                onChange={(e) => setCoverJobDesc(e.target.value)}
                rows={8}
                placeholder="Paste the full job description here..."
                className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Company (for history)" value={coverCompany} onChange={setCoverCompany} placeholder="e.g. dLocal" />
                <Field label="Role (for history)" value={coverRole} onChange={setCoverRole} placeholder="e.g. Cloud Architect" />
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Optional, but it keeps the generated letter identifiable in Career history.</p>
            </div>
          )}

          <DraftsPanel
            kind="cover"
            drafts={drafts}
            busyId={draftBusyId}
            error={draftsError}
            onContinue={continueDraft}
            onDelete={deleteDraft}
          />

          {coverError && (
            <div className="p-3 bg-red-900/40 border border-red-700 rounded text-red-300 text-sm">{coverError}</div>
          )}

          <button
            onClick={handleGenerateCoverLetter}
            disabled={coverGenerating || (!coverJobId && !coverJobDesc.trim())}
            className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg w-full"
          >
            {coverGenerating ? "Writing with Claude..." : "Generate cover letter →"}
          </button>

          {coverLetter && <p className="text-xs text-emerald-700 dark:text-emerald-300">Saved automatically to Career history.</p>}

          {coverLetter && (
            <div className="space-y-3">
              <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">
                Letter body <span className="text-slate-500 font-normal">(editable)</span>
              </label>
              <textarea
                value={coverLetter}
                onChange={(e) => setCoverLetter(e.target.value)}
                rows={12}
                className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white resize-y"
              />
              <button
                onClick={handleDownloadCoverLetter}
                disabled={coverDownloading || !coverLetter.trim()}
                className="w-full py-2.5 border border-brand text-brand hover:bg-brand/10 disabled:opacity-50 rounded-lg text-sm font-medium transition-colors"
              >
                {coverDownloading ? "Compiling..." : "Download PDF"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Resume Checker ──────────────────────────────────────────────────── */}
      {activeTab === "checker" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-1">Resume Checker</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Paste a job description and Claude analyzes how well your saved resume matches — ATS score, skills gaps, quick wins.
            </p>
          </div>

          <div className="space-y-3">
            <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">Job Description</label>
            <textarea
              value={checkJobDesc}
              onChange={(e) => setCheckJobDesc(e.target.value)}
              rows={8}
              placeholder="Paste the full job description here..."
              className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
            />
          </div>

          {checkError && (
            <div className="p-3 bg-red-900/40 border border-red-700 rounded text-red-300 text-sm">{checkError}</div>
          )}

          <button
            onClick={handleCheck}
            disabled={checking || !checkJobDesc.trim()}
            className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg w-full"
          >
            {checking ? "Analyzing with Claude..." : "Check my resume"}
          </button>

          {checkResult && (
            <div className="space-y-6 mt-4">
              {/* Score overview */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-5 flex items-center gap-4">
                  <ScoreRing score={checkResult.overall_score} size={72} />
                  <div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wide">Overall Match</p>
                    <p className="text-lg font-bold text-slate-900 dark:text-white">{checkResult.overall_score}/100</p>
                  </div>
                </div>
                <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-5 flex items-center gap-4">
                  <ScoreRing score={checkResult.ats_score} size={72} />
                  <div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 uppercase tracking-wide">ATS Score</p>
                    <p className="text-lg font-bold text-slate-900 dark:text-white">{checkResult.ats_score}/100</p>
                  </div>
                </div>
              </div>

              {/* Section scores */}
              <div className="grid grid-cols-2 gap-3">
                {Object.entries(checkResult.sections).map(([key, section]) => (
                  <div key={key} className="bg-slate-100/40 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-300 capitalize">
                        {key.replace(/_/g, " ")}
                      </span>
                      <span className={`text-sm font-bold ${
                        section.score >= 75 ? "text-green-400" : section.score >= 50 ? "text-amber-400" : "text-red-400"
                      }`}>
                        {section.score}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-slate-200 dark:bg-slate-700 rounded-full mb-2">
                      <div
                        className={`h-1 rounded-full ${section.score >= 75 ? "bg-green-500" : section.score >= 50 ? "bg-amber-500" : "bg-red-500"}`}
                        style={{ width: `${section.score}%` }}
                      />
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{section.feedback}</p>
                    {section.missing && section.missing.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {section.missing.slice(0, 4).map((m) => (
                          <span key={m} className="text-xs bg-red-900/40 text-red-300 px-1.5 py-0.5 rounded">{m}</span>
                        ))}
                      </div>
                    )}
                    {section.missing_keywords && section.missing_keywords.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {section.missing_keywords.slice(0, 4).map((m) => (
                          <span key={m} className="text-xs bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded">{m}</span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Summary */}
              <div className="bg-slate-100/40 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
                <p className="text-sm text-slate-700 dark:text-slate-300">{checkResult.summary}</p>
              </div>

              {/* Strengths & Gaps */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <h4 className="text-sm font-semibold text-green-400 mb-2">Top Strengths</h4>
                  <ul className="space-y-1.5">
                    {checkResult.top_strengths.map((s) => (
                      <li key={s} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                        <span className="text-green-500 mt-0.5">✓</span>{s}
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-red-400 mb-2">Critical Gaps</h4>
                  <ul className="space-y-1.5">
                    {checkResult.critical_gaps.map((g) => (
                      <li key={g} className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-300">
                        <span className="text-red-500 mt-0.5">✗</span>{g}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Quick wins */}
              <div>
                <h4 className="text-sm font-semibold text-brand mb-3">Quick Wins</h4>
                <ol className="space-y-2">
                  {checkResult.quick_wins.map((w, i) => (
                    <li key={i} className="flex items-start gap-3 bg-slate-100/40 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-3">
                      <span className="text-brand font-bold text-sm mt-0.5">{i + 1}</span>
                      <span className="text-sm text-slate-800 dark:text-slate-200">{w}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <button
                onClick={() => { setActiveTab("builder"); setStep(2); }}
                className="w-full py-2.5 border border-brand text-brand hover:bg-brand/10 rounded-lg text-sm font-medium transition-colors"
              >
                Edit resume based on feedback →
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Interview prep ───────────────────────────────────────────────── */}
      {activeTab === "prep" && (
        <div className="space-y-6">
          <div className="border-l-4 border-brand pl-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Answer practice</p>
            <h2 className="text-xl font-semibold mt-1">Prepare an answer you can actually own</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">
              Ask about a scenario, a tool, or an interview topic. The draft uses only your saved resume and flags when it needs a real example from you.
            </p>
          </div>

          <div className="space-y-3 bg-slate-100/40 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 rounded-xl p-4">
            <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">Your question</label>
            <textarea
              value={careerQuestion}
              onChange={(e) => setCareerQuestion(e.target.value)}
              rows={4}
              maxLength={1500}
              placeholder="Tell me about a time you used Docker to solve a problem."
              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
            />
            <label className="block text-sm text-slate-700 dark:text-slate-300 font-medium">Job description <span className="font-normal text-slate-500">(optional)</span></label>
            <textarea
              value={careerJobDesc}
              onChange={(e) => setCareerJobDesc(e.target.value)}
              rows={4}
              maxLength={6000}
              placeholder="Paste the role if you want the answer to target it."
              className="w-full bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
            />
            <button
              onClick={handleCareerQuestion}
              disabled={careerAnswering || careerQuestion.trim().length < 8}
              className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg w-full"
            >
              {careerAnswering ? "Drafting your answer..." : "Prepare answer →"}
            </button>
          </div>

          {careerAnswerError && (
            <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 rounded text-red-700 dark:text-red-300 text-sm">{careerAnswerError}</div>
          )}

          {careerAnswer && (
            <div className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 mb-3">Practice draft</p>
              <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-6">{careerAnswer}</p>
            </div>
          )}
        </div>
      )}

      {/* ── Company & industry interview brief ───────────────────────────── */}
      {activeTab === "brief" && (
        <div className="space-y-6">
          <div className="border-l-4 border-brand pl-4">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Free company research</p>
            <h2 className="text-xl font-semibold mt-1">Company & industry interview brief</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">
              Open this from a job card to prepare industry terms, metrics, trends, product context, competitors, business model, and positioning. It uses the job posting plus recent Google News sources and caches the result for seven days.
            </p>
          </div>

          {!briefJobId ? (
            <div className="p-4 bg-slate-100 dark:bg-slate-800 rounded-xl text-sm text-slate-600 dark:text-slate-400">
              Open a job from the Jobs page and choose <span className="font-medium">Company brief</span> to research that specific company.
            </div>
          ) : (
            <button
              onClick={handleInterviewBrief}
              disabled={briefLoading}
              className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg"
            >
              {briefLoading ? "Researching free sources..." : interviewBrief ? "Open cached brief" : "Prepare company brief →"}
            </button>
          )}

          {briefError && <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 rounded text-red-700 dark:text-red-300 text-sm">{briefError}</div>}

          {interviewBrief && (
            <div className="space-y-5">
              <section className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500 mb-2">{interviewBrief.company} · {interviewBrief.role}</p>
                <p className="text-sm text-slate-800 dark:text-slate-200 leading-6 whitespace-pre-wrap">{interviewBrief.overview}</p>
              </section>
              <div className="grid md:grid-cols-2 gap-4">
                <BriefList title="Industry concepts & terms" items={interviewBrief.industry_concepts.map((item) => `${item.term ?? ""}${item.why_it_matters ? ` — ${item.why_it_matters}` : ""}`)} />
                <BriefList title="Metrics to know" items={interviewBrief.metrics_to_know.map((item) => `${item.metric ?? ""}${item.why_it_matters ? ` — ${item.why_it_matters}` : ""}`)} />
                <BriefList title="Recent trends" items={interviewBrief.recent_trends} />
                <BriefList title="Recent launches" items={interviewBrief.recent_launches.map((item) => `${item.item} — ${item.evidence}`)} />
                <BriefList title="Pain points addressed" items={interviewBrief.pain_points_addressed} />
                <BriefList title="Open challenges" items={interviewBrief.open_challenges} />
                <BriefList title="Competitors" items={interviewBrief.competitors.map((item) => `${item.name ?? ""}${item.basis ? ` — ${item.basis}` : ""}`)} />
                <BriefList title="Revenue drivers" items={interviewBrief.revenue_drivers} />
              </div>
              <section className="grid md:grid-cols-2 gap-4">
                <div className="bg-slate-100/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Business model</p><p className="text-sm leading-6">{interviewBrief.business_model}</p></div>
                <div className="bg-slate-100/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl p-4"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Positioning</p><p className="text-sm leading-6">{interviewBrief.positioning}</p></div>
              </section>
              <BriefList title="Interview angles" items={interviewBrief.interview_angles} />
              {interviewBrief.evidence_gaps.length > 0 && <BriefList title="What to verify before the interview" items={interviewBrief.evidence_gaps} />}
              {interviewBrief.sources.length > 0 && (
                <section className="border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">Recent sources</p>
                  <ul className="space-y-2">
                    {interviewBrief.sources.map((source) => <li key={source.url} className="text-sm"><a href={source.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">{source.title}</a><span className="text-slate-500"> · {source.source}{source.published_at ? ` · ${source.published_at}` : ""}</span></li>)}
                  </ul>
                </section>
              )}
              <section className="border border-slate-200 dark:border-slate-700 rounded-xl p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1">Company evaluation (external)</p>
                <p className="text-xs text-slate-500 mb-3">
                  None of these have a free API, so these are just pre-filled search links to open and read yourself — no data pulled automatically.
                </p>
                <div className="flex flex-wrap gap-3">
                  {companyResearchLinks(interviewBrief.company).map((l) => (
                    <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" className="text-sm text-brand hover:underline">
                      {l.label} →
                    </a>
                  ))}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* ── Upskill ────────────────────────────────────────────────────────── */}
      {activeTab === "upskill" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-1">Skill Gap & Learning Plan</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Paste a job description for a targeted gap analysis, or leave it blank to analyze against your recently scored job matches.
            </p>
          </div>

          <textarea
            value={upskillJobDesc}
            onChange={(e) => setUpskillJobDesc(e.target.value)}
            rows={6}
            placeholder="Paste a job description here (optional)..."
            className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg px-4 py-3 text-sm text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-brand resize-y"
          />

          {upskillError && (
            <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 rounded text-red-700 dark:text-red-300 text-sm">{upskillError}</div>
          )}

          <button
            onClick={handleUpskill}
            disabled={upskilling}
            className="px-6 py-2.5 bg-brand hover:bg-brand/90 disabled:opacity-50 text-white text-sm font-medium rounded-lg w-full"
          >
            {upskilling ? "Analyzing gaps..." : "Analyze gaps →"}
          </button>

          {upskillResult && (
            <div className="space-y-4">
              <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
                <p className="text-sm text-slate-700 dark:text-slate-300">{upskillResult.summary}</p>
              </div>
              {upskillResult.gaps.map((gap, i) => (
                <div key={i} className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-900 dark:text-white">{gap.skill}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      gap.priority === "high" ? "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"
                      : gap.priority === "medium" ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"
                      : "bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400"
                    }`}>{gap.priority}</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{gap.why}</p>
                  <p className="text-xs text-slate-500">~{gap.estimated_hours}h · {gap.resources.join(", ")}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── CV History ─────────────────────────────────────────────────────── */}
      {activeTab === "history" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-xl font-semibold mb-1">Career history</h2>
            <p className="text-slate-600 dark:text-slate-400 text-sm">
              Tailored CVs, cover letters, practice answers and company briefs — grouped by company and kept for at least 90 days.
            </p>
          </div>

          {historyListError && (
            <div className="p-3 bg-red-100 dark:bg-red-900/40 border border-red-300 dark:border-red-700 rounded text-red-700 dark:text-red-300 text-sm">{historyListError}</div>
          )}

          {historyLoading ? (
            <p className="text-slate-600 dark:text-slate-400 text-sm">Loading…</p>
          ) : cvHistory.length === 0 ? (
            <div className="bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl p-8 text-center text-slate-600 dark:text-slate-400 text-sm">
              No generated material yet. New tailored CVs, cover letters and practice answers are saved here automatically.
            </div>
          ) : (
            <div className="space-y-5">
              {Object.entries(cvHistory.reduce<Record<string, CvHistoryEntry[]>>((groups, entry) => {
                (groups[entry.company] ??= []).push(entry);
                return groups;
              }, {})).map(([company, entries]) => (
                <section key={company} className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">{company}</h3>
                  {entries.map((entry) => {
                    const type = entry.artifact_type ?? "tailored_cv";
                    const typeLabel = type === "cover_letter" ? "Cover letter" : type === "interview_answer" ? "Interview answer" : type === "company_brief" ? "Company brief" : "Tailored CV";
                    const canDownload = type === "tailored_cv";
                    return <div key={entry.created_at} className="flex items-center justify-between gap-3 bg-slate-100/60 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-4">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 dark:text-white truncate">{typeLabel} · {entry.role}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                          {new Date(entry.created_at).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })}
                          {canDownload && <> · {TEMPLATES.find((template) => template.id === entry.template)?.label ?? entry.template}</>}
                          {entry.language && entry.language !== "Original" ? ` · ${entry.language}` : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 flex-shrink-0">
                        {canDownload ? <button onClick={() => handleDownloadHistoryEntry(entry)} disabled={downloadingEntry === entry.created_at} className="text-xs text-brand hover:underline disabled:opacity-50 whitespace-nowrap">{downloadingEntry === entry.created_at ? "Downloading..." : "Download"}</button> : <button onClick={() => handleOpenHistoryEntry(entry)} disabled={historyPreviewLoading === entry.created_at} className="text-xs text-brand hover:underline disabled:opacity-50 whitespace-nowrap">{historyPreviewLoading === entry.created_at ? "Opening..." : "Open"}</button>}
                        <button onClick={() => handleDeleteHistoryEntry(entry.created_at)} className="text-xs text-red-500 dark:text-red-400 hover:underline whitespace-nowrap">Delete</button>
                      </div>
                    </div>;
                  })}
                </section>
              ))}
            </div>
          )}

          {historyPreview && (
            <section className="bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="font-semibold text-slate-900 dark:text-white">{historyPreview.company} · {historyPreview.role}</h3>
                <button onClick={() => setHistoryPreview(null)} className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white">Close</button>
              </div>
              {historyPreview.question && <p className="text-sm font-medium text-slate-800 dark:text-slate-200">Question: {historyPreview.question}</p>}
              <pre className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700 dark:text-slate-300 font-sans">{typeof historyPreview.content === "string" ? historyPreview.content : JSON.stringify(historyPreview.content, null, 2)}</pre>
            </section>
          )}
        </div>
      )}
      </div>
    </>
  );
}
