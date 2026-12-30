// Ask Pravah eval set: questions people in each role really ask, with the facts a correct answer must contain.
// Run offline by eval.test.ts against the seed: retrieval, partial grounding and tool routing (meetings included), with no model call.
// "dontKnow" = the documents and the FAQ don't cover it (or one part of it): the answer must say "I don't know — ask …".
// Facts are quoted from the seed documents (src/data/seed.ts) and the HR-approved FAQ (answered anonymous questions).

export interface EvalCase {
  q: string;
  /** Every one must appear in the answer (case-insensitive). */
  facts: string[];
  /** The answer (or one part of it) must say "I don't know — ask …". */
  dontKnow?: boolean;
  /** A source the answer must cite. */
  cites?: string;
  /** The tool the answer must come from (routing), e.g. get_meetings. */
  tool?: string;
  /** Text that must NOT appear (e.g. another person's meeting date). */
  absent?: string[];
}

export const EVAL_PEOPLE = { joiner: "emp_sneha", manager: "emp_ananya", buddy: "emp_karan", hr: "emp_meera" } as const;

export const EVAL_SET: Record<keyof typeof EVAL_PEOPLE, EvalCase[]> = {
  joiner: [
    { q: "When is my 30-day check-in?", facts: ["Day-30 check-in", "22 Dec", "missed"], tool: "get_meetings" },
    { q: "When is Aarav's 30-day check-in?", facts: ["I can only see your own meetings"], tool: "get_meetings", absent: ["22 Dec", "25 Dec"] },
    // ↑ calendar questions (get_meetings, scoped per role)
    { q: "How many sick days do I get?", facts: ["12 days a year", "from Day 1"], cites: "Leave policy summary" },
    { q: "Can I work from home in my first month, and how many sick days do I get?", facts: ["three days a week", "12 days a year"], cites: "HR-approved FAQ" },
    { q: "When is the POSH training due?", facts: ["Day 7"], cites: "POSH overview" },
    { q: "Who do I contact about payroll?", facts: ["payroll@acevector.example"], cites: "Employee support directory" },
    { q: "When do I get my laptop?", facts: ["Day 1", "IT desk"], cites: "IT access guide" },
    { q: "Is MFA mandatory?", facts: ["authenticator"], cites: "IT access guide" },
    { q: "How do I apply for leave?", facts: ["HRMS", "3 working days"], cites: "Leave policy summary" },
    { q: "When is the first salary credited if I join mid-month?", facts: ["last working day"], cites: "HR-approved FAQ" },
    { q: "How many public holidays are there?", facts: ["10 fixed holidays"], cites: "Leave policy summary" },
    { q: "How do I report a data leak?", facts: ["24 hours", "security@acevector.example"], cites: "PII & data handling" },
    { q: "What's my progress?", facts: ["35%"] },
    { q: "What is the dress code?", facts: [], dontKnow: true },
    { q: "How do I claim my home internet reimbursement?", facts: [], dontKnow: true },
    { q: "Do I need a medical certificate for sick leave, and is there a gym at the office?", facts: ["2 consecutive sick days"], dontKnow: true, cites: "Leave policy summary" },
  ],
  manager: [
    { q: "Which of my joiners' meetings were missed?", facts: ["Sneha", "Day-30 check-in"] },
    { q: "When is Sneha's next 1:1?", facts: ["1:1 with Ananya", "29 Dec"], tool: "get_meetings" },
    { q: "When is Aarav's 30-day check-in?", facts: ["I can only see your joiners' meetings and the ones you attend"], tool: "get_meetings", absent: ["25 Dec"] },
    { q: "What is Aarav's health score?", facts: ["I can only answer about your own joiners — for Aarav, ask HR or their manager."], absent: ["Security team", "85"] },
    // ↑ calendar questions (get_meetings, scoped per role)
    { q: "Who needs attention?", facts: ["Sneha"] },
    { q: "How is Sneha doing?", facts: ["Sneha", "/100"] },
    { q: "How many days of earned leave does a new joiner get?", facts: ["18 days a year"], cites: "Leave policy summary" },
    { q: "Who is covered by ESI?", facts: ["₹21,000"], cites: "Labour law & statutory basics" },
    { q: "When must the POSH training be completed?", facts: ["Day 7"], cites: "POSH overview" },
    { q: "How long does VPN access take?", facts: ["1 working day"], cites: "IT access guide" },
    { q: "Which gifts must be declared?", facts: ["₹5,000"], cites: "Code of conduct" },
    { q: "When must conflicts of interest be declared?", facts: ["30 days"], cites: "Code of conduct" },
    { q: "What is the PF contribution?", facts: ["12% of basic salary"], cites: "Labour law & statutory basics" },
    { q: "Can my joiner work from home on Fridays?", facts: ["agreed with your manager"], cites: "HR-approved FAQ" },
    { q: "What is the notice period for resignation?", facts: [], dontKnow: true },
    { q: "When is salary paid, and how is overtime calculated?", facts: ["last working day"], dontKnow: true, cites: "HR-approved FAQ" },
  ],
  buddy: [
    { q: "When was Aarav's buddy lunch?", facts: ["Buddy lunch with Karan", "25 Nov"], tool: "get_meetings" },
    { q: "When is Aarav's 30-day check-in?", facts: ["I can only see the meetings you attend"], tool: "get_meetings", absent: ["25 Dec"] },
    { q: "How is Sneha doing with her tasks and feedback?", facts: ["I can only answer about the joiners you buddy — for Sneha, ask their manager or HR."], absent: ["Security team", "35%"] },
    // ↑ calendar questions (get_meetings, scoped per role)
    { q: "What should a tech joiner do in week 1?", facts: ["starter PR"], cites: "Technology learning path" },
    { q: "What are the code-review norms?", facts: ["two approvals"], cites: "Technology learning path" },
    { q: "When should a joiner be on the on-call rotation?", facts: ["Day 90"], cites: "Technology learning path" },
    { q: "Who handles seat and ID card requests?", facts: ["facilities@acevector.example"], cites: "Employee support directory" },
    { q: "Where is the IT desk?", facts: ["2nd floor"], cites: "IT access guide" },
    { q: "How do I raise a POSH complaint?", facts: ["ic@acevector.example"], cites: "POSH overview" },
    { q: "Can I share files with anyone with the link?", facts: ["named access"], cites: "PII & data handling" },
    { q: "What is the escalation time for a P1?", facts: ["2 hours"], cites: "Customer Success learning path" },
    { q: "When is the IT helpdesk open?", facts: ["9 am–7 pm"], cites: "IT access guide" },
    { q: "Is there a budget for buddy lunches?", facts: [], dontKnow: true },
  ],
  hr: [
    { q: "Which meetings are double-booked?", facts: ["Ananya Sharma", "29 Dec"] },
    // ↑ calendar questions (get_meetings, scoped per role)
    { q: "Where are the onboarding bottlenecks?", facts: ["overdue"] },
    { q: "Which compliance tasks are overdue?", facts: ["overdue"] },
    { q: "Who needs attention?", facts: ["Sneha"] },
    { q: "How is Priya doing?", facts: ["Priya", "/100"] },
    { q: "When is gratuity payable?", facts: ["5 years"], cites: "Labour law & statutory basics" },
    { q: "How long does the IC have to complete an inquiry?", facts: ["90 days"], cites: "POSH overview" },
    { q: "How many optional holidays are there?", facts: ["2 optional holidays"], cites: "Leave policy summary" },
    { q: "When does an HR joiner run the People-Ops improvement project?", facts: ["Day 50"], cites: "HR learning path" },
    { q: "How long is the PII training?", facts: ["30 minutes"], cites: "PII & data handling" },
    { q: "What is the maternity leave policy?", facts: [], dontKnow: true },
    { q: "How many sick days do joiners get, and what is the relocation bonus?", facts: ["12 days a year"], dontKnow: true, cites: "Leave policy summary" },
  ],
};
