// IB command terms: what each asks for and what a full-mark answer looks like, in Ascent's own words.
// Shown when you point at a command term in a question (ctWrap) and on the question's tag.
const COMMAND_TERMS = {
  "Analyse": ["Break it into its parts and show how they relate, to bring out the key elements or structure.", "Several linked points, each explained, not just listed."],
  "Annotate": ["Add brief notes to a diagram or graph.", "Short labels with a few words of explanation each."],
  "Apply": ["Use an idea, equation or principle in a given situation.", "Name the principle, then show it working on the specific case."],
  "Calculate": ["Get a numerical answer, showing the working.", "Equation, substitution, answer with units and sensible significant figures."],
  "Comment": ["Give a judgement on a statement or result.", "A clear judgement plus the reason for it."],
  "Compare": ["Give similarities between two or more things, referring to both all the way through.", "Point-by-point: 'both A and B…', not two separate descriptions."],
  "Compare and contrast": ["Give similarities and differences, referring to both all the way through.", "Point-by-point similarities and differences, with linking words (whereas, both)."],
  "Construct": ["Show information in a diagram or logical form.", "A complete, labelled diagram, table or argument."],
  "Contrast": ["Give the differences between two or more things, referring to both.", "Point-by-point differences: 'A …, whereas B …'."],
  "Deduce": ["Reach a conclusion from the information given.", "Show the reasoning step from the given facts to the conclusion."],
  "Define": ["Give the precise meaning of a word or quantity.", "The exact textbook definition; for a quantity, include what it's a ratio or rate of."],
  "Demonstrate": ["Make clear by reasoning or evidence, with examples or practical use.", "A worked example or evidence that proves the point."],
  "Derive": ["Manipulate a relationship to get a new equation.", "Start from known equations, show each algebra step, end at the target."],
  "Describe": ["Give a detailed account.", "Several specific features or steps; no explanation of why needed."],
  "Design": ["Produce a plan or method.", "Variables, method steps, equipment and how data will be used."],
  "Determine": ["Get the only possible answer.", "Working that leads to one definite answer (often numerical)."],
  "Discuss": ["Give a balanced review with a range of arguments or factors, backed by evidence.", "Points for and against, evidence for each, then a conclusion."],
  "Distinguish": ["Make clear the differences between two or more things.", "Each difference stated for both items."],
  "Draw": ["Show by a labelled, accurate diagram or graph.", "Ruler lines, labelled axes with units, points plotted accurately."],
  "Estimate": ["Get an approximate value.", "Reasonable assumptions or rounded numbers, a value with units, often to 1 sig. fig."],
  "Evaluate": ["Assess implications and limitations: make a judgement on strengths and weaknesses.", "Strengths and weaknesses with evidence, then a clear overall judgement."],
  "Examine": ["Consider an argument or concept in a way that uncovers its assumptions and links.", "Look at it from several angles, question assumptions, reach a view."],
  "Explain": ["Give a detailed account including reasons or causes.", "Each point followed by 'because…' or 'which means…'."],
  "Explore": ["Investigate without preconceptions about the outcome.", "Several possibilities considered, each developed."],
  "Find": ["Get an answer, showing relevant stages in the working.", "Key steps of working and the answer."],
  "Hence": ["Use the previous part to get the answer.", "Your answer must use the result just found; other methods may get no marks."],
  "Hence or otherwise": ["The previous part is suggested, but any method is allowed.", "Any valid working and the answer."],
  "Identify": ["Pick out the answer from several possibilities.", "A name or short phrase; no explanation needed."],
  "Interpret": ["Use knowledge to recognise trends and draw conclusions from information.", "State the trend or pattern and what it means, with values from the data."],
  "Investigate": ["Observe, study or examine systematically to establish facts and reach conclusions.", "Method, evidence, conclusion."],
  "Justify": ["Give valid reasons or evidence for an answer or conclusion.", "Your answer plus the evidence or reasoning that supports it."],
  "Label": ["Add labels to a diagram.", "Names on the right parts, with clear label lines."],
  "List": ["Give a sequence of brief answers with no explanation.", "Short items, one per line."],
  "Outline": ["Give a brief account or summary.", "The main points in a sentence or two each."],
  "Plot": ["Mark the position of points on a diagram.", "Accurate points on labelled axes; join only if asked."],
  "Predict": ["Give an expected result.", "The result, often with a brief reason."],
  "Prove": ["Use a sequence of logical steps to get the required result formally.", "Every step justified, ending exactly at the result."],
  "Show": ["Give the steps in a calculation or derivation.", "All working, so the result is clearly reached."],
  "Show that": ["Get the given result: the answer is in the question, the marks are for the working.", "Full working ending at the given value, to one more significant figure than given."],
  "Sketch": ["A diagram or graph showing the general shape and key features.", "Labelled axes, correct shape, key points (intercepts, maxima) marked; no exact scale needed."],
  "Solve": ["Get the answer(s) using algebra, numbers or a GDC.", "Method (or GDC used) and every solution."],
  "State": ["Give a specific name, value or other brief answer without explanation.", "One word, phrase or value."],
  "Suggest": ["Propose a solution, hypothesis or other possible answer.", "A plausible answer with a brief reason; it doesn't have to be the only one."],
  "Summarize": ["Give the main points in brief.", "The key points only, condensed."],
  "To what extent": ["Consider how far something is true, with arguments and evidence, ending in a judgement.", "Arguments for and against with evidence, then 'to a large/limited extent because…'."],
  "Trace": ["Follow and record the action of an algorithm.", "A trace table showing each variable at each step."],
  "Verify": ["Provide evidence that validates the result.", "Substitute or check, and state that it agrees."],
  "Write down": ["Get the answer with little or no working.", "The answer; working isn't expected."],
};
const CT_RE = new RegExp("\\b(" + Object.keys(COMMAND_TERMS).sort((a, b) => b.length - a.length).map(k => k.replace(/ /g, "\\s+")).join("|") + ")\\b", "g");
// already-escaped question HTML → the same, with each command term wrapped in a hover tip
function ctWrap(html) {
  return String(html).replace(CT_RE, m => {
    const k = Object.keys(COMMAND_TERMS).find(x => x === m.replace(/\s+/g, " "));
    if (!k) return m;
    const [what, how] = COMMAND_TERMS[k];
    return `<span class="ct" tabindex="0" data-tip="${ctAttr(`${k}: ${what}\nA full answer: ${how}`)}">${m}</span>`;
  });
}
function ctTip(term) { const k = Object.keys(COMMAND_TERMS).find(x => x.toLowerCase() === String(term || "").toLowerCase()); return k ? `${k}: ${COMMAND_TERMS[k][0]}\nA full answer: ${COMMAND_TERMS[k][1]}` : ""; }
function ctAttr(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

if (typeof module !== "undefined") module.exports = { COMMAND_TERMS, ctWrap, ctTip };
