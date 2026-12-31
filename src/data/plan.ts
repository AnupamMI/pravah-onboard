// The AceVector 90-day plan as DATA. Templates are rows, not code: a department variant is the base plan
// plus a few overrides/extra activities. To add a journey (e.g. Product), add a template + activities here
// (seed) or through the HR form — nothing else changes.
import type { JourneyTemplate, OwnerRole, Phase, Resource, TemplateActivity, VerifyKind } from "@/lib/types";

type ActivityDef = {
  key: string;
  phase: Phase;
  title: string;
  what_to_expect: string;
  owner_role: OwnerRole;
  start_day: number;
  end_day: number;
  mandatory?: boolean;
  tags: string[];
  resources?: Resource[];
  /** Evidence rule (see src/lib/verification.ts). Unset → none. */
  verify?: VerifyKind;
};

const doc = (title: string, doc_id: string): Resource => ({ title, doc_id });

/** The 22 activities of AceVector's reference plan, in order (BASE_ACTIVITIES below has exactly these keys). */
export const ACTIVITY_KEYS = [
  "joining_docs", "welcome_email", "manager_brief", "success_measures", "mgr_buddy_calls", "readiness",
  "welcome_essentials", "business_orientation", "workspace_setup", "buddy_lunch", "support_directory", "posh_pii", "job_training", "kra", "role_shadowing", "functional_overview", "cohort_ceo", "go_live",
  "survey30", "skip_level", "milestone90", "survey90",
] as const;
export type ActivityKey = (typeof ACTIVITY_KEYS)[number];

/**
 * The 22 activities of the default AceVector plan. Day 0 = joining date.
 * verify: learning / policy reading → quiz; POSH & PII and other compliance → quiz_ack; meetings with the buddy or
 * manager → confirm (the owner confirms); KRA → joiner_confirm (the manager marks it done, the joiner confirms);
 * joining documents → hr_verify; everything else → none (self-reported). Texts and timings: AceVector's reference plan.
 */
export const BASE_ACTIVITIES: ActivityDef[] = [
  // ---- PRE-JOINING (before Day 1)
  { key: "joining_docs", phase: "pre", title: "Joining Documentation", what_to_expect: "Complete your pre-joining formalities by uploading the required documents on the HRMS portal", owner_role: "joiner", start_day: -14, end_day: -7, mandatory: true, verify: "hr_verify", tags: ["compliance"] },
  { key: "welcome_email", phase: "pre", title: "Welcome Email", what_to_expect: "Your Day-1 plan, timing, venue and documents", owner_role: "hr", start_day: -7, end_day: -5, tags: ["people"] },
  { key: "manager_brief", phase: "pre", title: "Manager Brief", what_to_expect: "Your manager gets ready with your first projects", owner_role: "manager", start_day: -10, end_day: -3, tags: ["role"] },
  { key: "success_measures", phase: "pre", title: "Success Measures Defined", what_to_expect: "Your manager defines what success looks like", owner_role: "manager", start_day: -10, end_day: -3, tags: ["role", "impact"] },
  { key: "mgr_buddy_calls", phase: "pre", title: "Manager & Buddy Calls", what_to_expect: "A hello from your manager and buddy", owner_role: "manager", start_day: -5, end_day: -2, verify: "confirm", tags: ["people"] },
  { key: "readiness", phase: "pre", title: "Pre-Joining Readiness", what_to_expect: "Laptop, access, seat and joining kit ready", owner_role: "it", start_day: -5, end_day: -1, mandatory: true, tags: ["readiness"], resources: [doc("IT access guide", "doc_it")] },
  // ---- ONBOARDING (Day 1–30)
  { key: "welcome_essentials", phase: "onboarding", title: "Welcome & Joining Essentials", what_to_expect: "Paperwork and joining formalities", owner_role: "hr", start_day: 1, end_day: 1, tags: ["people"] },
  { key: "business_orientation", phase: "onboarding", title: "Business Orientation", what_to_expect: "Company overview, policies and code of conduct", owner_role: "hr", start_day: 1, end_day: 1, mandatory: true, verify: "quiz_ack", tags: ["business", "compliance"], resources: [doc("Code of conduct", "doc_conduct"), doc("Leave policy summary", "doc_leave")] },
  { key: "workspace_setup", phase: "onboarding", title: "Workspace & Systems Setup", what_to_expect: "Laptop, tools and system access", owner_role: "it", start_day: 1, end_day: 1, tags: ["role"], resources: [doc("IT access guide", "doc_it")] },
  { key: "buddy_lunch", phase: "onboarding", title: "Meet Your Buddy & Team Lunch", what_to_expect: "Your first friends at AceVector", owner_role: "buddy", start_day: 1, end_day: 1, verify: "confirm", tags: ["people"] },
  { key: "support_directory", phase: "onboarding", title: "Employee Support Directory", what_to_expect: "Who to reach for HR, Admin, IT and more", owner_role: "joiner", start_day: 1, end_day: 1, verify: "quiz", tags: ["people"], resources: [doc("Employee support directory", "doc_support")] },
  { key: "posh_pii", phase: "onboarding", title: "POSH & PII Training", what_to_expect: "A safe workplace and careful data handling", owner_role: "joiner", start_day: 1, end_day: 7, mandatory: true, verify: "quiz_ack", tags: ["compliance", "posh", "pii"], resources: [doc("POSH overview", "doc_posh"), doc("PII & data handling", "doc_pii")] },
  { key: "job_training", phase: "onboarding", title: "Job-Specific Training", what_to_expect: "Learn your role, step by step", owner_role: "joiner", start_day: 2, end_day: 5, tags: ["role"] },
  { key: "kra", phase: "onboarding", title: "Performance & Success Alignment (KRA)", what_to_expect: "Agree your goals with your manager", owner_role: "manager", start_day: 13, end_day: 16, mandatory: true, verify: "joiner_confirm", tags: ["role", "impact"] },
  { key: "role_shadowing", phase: "onboarding", title: "Role Shadowing & Guided Practice", what_to_expect: "Watch, try, then get feedback", owner_role: "buddy", start_day: 17, end_day: 28, tags: ["role"] },
  { key: "functional_overview", phase: "onboarding", title: "Functional Business Overview", what_to_expect: "How our business and products fit together", owner_role: "manager", start_day: 15, end_day: 28, tags: ["business"] },
  { key: "cohort_ceo", phase: "onboarding", title: "Week-4 Cohort: CEO & Unscripted", what_to_expect: "See the business and leadership up close", owner_role: "hr", start_day: 22, end_day: 28, tags: ["business", "people"] },
  { key: "go_live", phase: "onboarding", title: "Go-Live, Certification & Welcome Kit", what_to_expect: "You are ready to work independently", owner_role: "manager", start_day: 30, end_day: 30, mandatory: true, tags: ["milestone", "impact"] },
  // ---- POST-ONBOARDING (Day 30–90)
  { key: "survey30", phase: "post", title: "30-Day Experience Survey", what_to_expect: "Tell us how your first 30 days went", owner_role: "joiner", start_day: 31, end_day: 35, tags: ["survey"] },
  { key: "skip_level", phase: "post", title: "Skip-Level & Role Alignment Dialogues", what_to_expect: "Two-way talks on your role and growth with manager & skip level", owner_role: "manager", start_day: 45, end_day: 45, verify: "confirm", tags: ["people", "role"] },
  { key: "milestone90", phase: "post", title: "90-Day Milestone Check (People Partner)", what_to_expect: "Review progress, role clarity and next steps", owner_role: "hr", start_day: 90, end_day: 90, mandatory: true, tags: ["milestone", "impact"] },
  { key: "survey90", phase: "post", title: "90-Day Experience Survey", what_to_expect: "Tell us how your first 90 days went", owner_role: "joiner", start_day: 91, end_day: 95, tags: ["survey"] },
];

type Variant = {
  template: JourneyTemplate;
  overrides?: Record<string, Partial<ActivityDef>>;
  extra?: ActivityDef[];
};

export const VARIANTS: Variant[] = [
  { template: { id: "tpl_default", name: "AceVector 90-day plan", match_rules: {}, is_default: true } },
  {
    template: { id: "tpl_tech", name: "Technology 90-day plan", match_rules: { department: "Technology" }, is_default: false },
    overrides: {
      job_training: { title: "Technical Training: dev setup, codebase & code review", what_to_expect: "Set up your dev environment, ship a starter PR and learn our code-review norms.", resources: [doc("Technology learning path", "doc_learn_tech")], verify: "quiz" },
    },
  },
  {
    template: { id: "tpl_hr", name: "HR 90-day plan", match_rules: { department: "HR" }, is_default: false },
    overrides: { job_training: { resources: [doc("HR learning path", "doc_learn_hr")], verify: "quiz" } },
    extra: [
      { key: "hr_tools", phase: "onboarding", title: "HRMS & ATS Tools Training", what_to_expect: "Hands-on with our HRMS and applicant-tracking system.", owner_role: "joiner", start_day: 2, end_day: 5, verify: "quiz", tags: ["role"], resources: [doc("HR learning path", "doc_learn_hr")] },
      { key: "hr_data_signoff", phase: "onboarding", title: "Employee Data Access & Confidentiality Sign-off", what_to_expect: "HR sees personal data: read and sign the confidentiality undertaking.", owner_role: "joiner", start_day: 1, end_day: 5, mandatory: true, verify: "quiz_ack", tags: ["compliance", "pii"], resources: [doc("PII & data handling", "doc_pii")] },
      { key: "hr_labour_law", phase: "onboarding", title: "Labour Law & Statutory Compliance Basics", what_to_expect: "PF, ESI, gratuity, Shops & Establishments — the basics every HR person needs.", owner_role: "joiner", start_day: 3, end_day: 10, mandatory: true, verify: "quiz_ack", tags: ["compliance", "business"], resources: [doc("Labour law & statutory basics", "doc_labour")] },
      { key: "hr_project", phase: "post", title: "People-Ops Improvement Project", what_to_expect: "Own one small improvement end-to-end and present it at your 90-day check.", owner_role: "joiner", start_day: 50, end_day: 88, tags: ["impact"] },
    ],
  },
  {
    template: { id: "tpl_cs", name: "Customer Success 90-day plan", match_rules: { department: "Customer Success" }, is_default: false },
    overrides: {
      job_training: { title: "Customer Success Playbook Training", what_to_expect: "Customer lifecycle, CRM hygiene, escalation paths.", resources: [doc("Customer Success learning path", "doc_learn_cs")], verify: "quiz" },
    },
    extra: [
      { key: "cs_product", phase: "onboarding", title: "Product Training", what_to_expect: "Demo-level knowledge of the product you support.", owner_role: "joiner", start_day: 2, end_day: 8, verify: "quiz", tags: ["role", "business"], resources: [doc("Customer Success learning path", "doc_learn_cs")] },
      { key: "cs_accounts", phase: "post", title: "Own Your First Customer Accounts", what_to_expect: "Take over a small book of accounts with your buddy as backup.", owner_role: "joiner", start_day: 35, end_day: 60, tags: ["impact", "role"] },
    ],
  },
  {
    // Product: department "Product", or any designation containing "Product Manager".
    template: { id: "tpl_product", name: "Product 90-day plan", match_rules: { any: [{ department: "Product" }, { designation_contains: "Product Manager" }] }, is_default: false },
    overrides: {
      job_training: { title: "Product Tools Training: analytics, Jira & design reviews", what_to_expect: "Get access to the analytics stack, learn the Jira workflow and sit in on a design review.", resources: [doc("Product learning path", "doc_learn_product")], verify: "quiz" },
    },
    extra: [
      { key: "pm_roadmap", phase: "onboarding", title: "Roadmap & Metrics Walkthrough", what_to_expect: "Your manager walks you through the product roadmap, north-star metric and the dashboards behind it.", owner_role: "manager", start_day: 3, end_day: 6, verify: "confirm", tags: ["business", "impact"], resources: [doc("Product learning path", "doc_learn_product")] },
      { key: "pm_discovery", phase: "onboarding", title: "Product Discovery Shadowing", what_to_expect: "Shadow your buddy through one discovery cycle: problem framing, opportunity sizing, solution review.", owner_role: "buddy", start_day: 5, end_day: 12, verify: "confirm", tags: ["role"] },
      { key: "pm_interviews", phase: "onboarding", title: "Customer Interview Sit-in", what_to_expect: "Sit in on at least three customer interviews and write up the top insights.", owner_role: "joiner", start_day: 10, end_day: 20, tags: ["role", "business"] },
      { key: "pm_prd", phase: "post", title: "PRD Writing Practice", what_to_expect: "Write a PRD for a small feature, get it reviewed by your buddy and present it to the team.", owner_role: "joiner", start_day: 35, end_day: 50, tags: ["impact", "role"], resources: [doc("Product learning path", "doc_learn_product")] },
    ],
  },
];

export function buildTemplates(): { templates: JourneyTemplate[]; activities: TemplateActivity[] } {
  const templates: JourneyTemplate[] = [];
  const activities: TemplateActivity[] = [];
  for (const v of VARIANTS) {
    templates.push(v.template);
    const defs = [...BASE_ACTIVITIES.map((a) => ({ ...a, ...(v.overrides?.[a.key] ?? {}) })), ...(v.extra ?? [])];
    defs.forEach((a, i) =>
      activities.push({
        id: `${v.template.id}__${a.key}`,
        template_id: v.template.id,
        seq: i + 1,
        phase: a.phase,
        title: a.title,
        what_to_expect: a.what_to_expect,
        owner_role: a.owner_role,
        start_day: a.start_day,
        end_day: a.end_day,
        resources: a.resources ?? [],
        mandatory: a.mandatory ?? false,
        tags: a.tags,
        verify: a.verify ?? "none",
      }),
    );
  }
  return { templates, activities };
}
