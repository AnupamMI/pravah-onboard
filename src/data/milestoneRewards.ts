// What the journey map's mystery boxes reveal: real things, never random rewards and never points.
//   end of pre-joining → a tip from a successful past joiner in the same role (curated set below; a later version
//                         reads these from past cohorts)
//   Day 30 go-live     → the welcome kit
//   Day 45             → the Week-4 CEO cohort invite (the joiner's own cohort meeting)
//   Day 90             → the 90-day certificate
// All people are fictional.

export interface RoleTip {
  text: string;
  /** Who said it: a fictional past joiner in the same role. */
  from: string;
}

/** Tips by role keyword (matched in the designation, first match wins), then by department, then the default. */
export const ROLE_TIPS: { match: RegExp; department?: string; tip: RoleTip }[] = [
  { match: /software engineer|developer/i, tip: { text: "Ship your starter PR in Week 1, however small. Reviews teach you the codebase faster than reading it.", from: "Ishaan, Software Engineer, joined in March (fictional past joiner)" } },
  { match: /product engineer/i, tip: { text: "Sit in on one customer call early. Every product decision made more sense after I'd heard a user describe the problem.", from: "Meher, Product Engineer, joined in June (fictional past joiner)" } },
  { match: /talent acquisition|recruit/i, tip: { text: "Shadow three full interview loops before running one; write down the questions that worked.", from: "Tanvi, Talent Acquisition Associate, joined in April (fictional past joiner)" } },
  { match: /people operations|hr associate|people partner/i, tip: { text: "Learn the HRMS by fixing one real record with your buddy watching. You'll remember it far better than the manual.", from: "Rhea, People Operations Associate, joined in May (fictional past joiner)" } },
  { match: /cs associate|customer success/i, tip: { text: "Read the last month of escalations before your first account. Patterns repeat, and you'll spot them on day one.", from: "Aditya, CS Associate, joined in February (fictional past joiner)" } },
  { match: /product manager/i, tip: { text: "Ask for the north-star metric's dashboard in Week 1 and check it daily; your first good question will come from it.", from: "Neel, Product Manager, joined in July (fictional past joiner)" } },
  { match: /./, department: "Technology", tip: { text: "Pair with your buddy on one bug a week for the first month.", from: "a Technology joiner from last year (fictional past joiner)" } },
  { match: /./, department: "HR", tip: { text: "Keep a list of every question people ask you; it becomes your FAQ by Day 30.", from: "an HR joiner from last year (fictional past joiner)" } },
  { match: /./, department: "Customer Success", tip: { text: "Book 15 minutes with Product every week; your customers' questions get answered faster.", from: "a CS joiner from last year (fictional past joiner)" } },
  { match: /./, tip: { text: "Write down three things you didn't understand each week and bring them to your 1:1.", from: "a past AceVector joiner (fictional)" } },
];

export function roleTip(designation: string, department: string): RoleTip {
  const byRole = ROLE_TIPS.find((t) => !t.department && t.match.source !== "." && t.match.test(designation));
  const byDept = ROLE_TIPS.find((t) => t.department === department);
  return (byRole ?? byDept ?? ROLE_TIPS[ROLE_TIPS.length - 1]).tip;
}

/** The welcome kit (fictional company, demo items). */
export const WELCOME_KIT = {
  title: "Your AceVector welcome kit",
  items: ["AceVector hoodie and notebook", "Desk plant for your seat", "A handwritten note from your manager", "Your Day-30 badge on your profile"],
  pickup: "Collect it from Facilities, ground floor (Demo — not really sent).",
};

export const CERTIFICATE = {
  title: "90-day onboarding certificate",
  note: "Demo — not a real document.",
};
