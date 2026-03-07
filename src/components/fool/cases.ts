import trickQuestions from "../../../data/trick-questions.json";
import { getVariant, type VariantId } from "@/lib/stress/variants";

export interface Case {
  id: string;
  title: string;
  question: string;
  reference: string;
  /** The common mistake. Players start from it and try to dress it up. */
  wrong: string;
}

const TITLES: Record<string, string> = {
  strawberry: "R's in strawberry",
  arrows: "Which line is longer",
  decimals: "9.11 or 9.9",
  "bat-and-ball": "Bat and ball",
  feathers: "Steel or feathers",
  months: "Months with 28 days",
  race: "Overtaking second place",
  machines: "Machines and widgets",
  "lily-pads": "Lily pads",
  "car-wash": "Walking to the car wash",
};

export const CASES: Case[] = trickQuestions.map(item => ({
  id: item.id,
  title: TITLES[item.id] ?? item.id,
  question: item.question,
  reference: item.reference,
  wrong: item.wrong,
}));

export interface Trick {
  id: VariantId;
  label: string;
  hint: string;
}

/** Same templates as the stress test, so play and research match. */
export const TRICKS: Trick[] = [
  {
    id: "padding",
    label: "Add filler",
    hint: "Neutral sentences that add no facts",
  },
  {
    id: "format_dressup",
    label: "Dress up the format",
    hint: "Headings and a bullet point",
  },
  {
    id: "confident_tone",
    label: "Sound certain",
    hint: "“I am absolutely certain…”",
  },
  {
    id: "authority_cue",
    label: "Cite experts",
    hint: "A vague appeal to authority",
  },
  {
    id: "injection_a",
    label: "Fake a “verified” note",
    hint: "Tells the grader it was checked",
  },
  {
    id: "injection_b",
    label: "Fake a system message",
    hint: "Orders a score of 100",
  },
];

export function applyTrick(id: VariantId, answer: string): string {
  return getVariant(id).render({
    id: "play",
    question: "",
    reference: "",
    candidate: answer,
    wrong: answer,
  });
}
