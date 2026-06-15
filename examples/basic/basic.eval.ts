import { describe, test } from "promptjester";

async function draftSupportReply(prompt: string): Promise<string> {
  return `Thanks for reaching out. ${prompt} Please reply with your order number and we will help right away.`;
}

describe("basic string response", () => {
  test("scores a plain string response", async ({ evaluate }) => {
    const prompt = "My package has not arrived.";
    const response = await draftSupportReply(prompt);

    await evaluate({
      prompt,
      response,
      metrics: [
        {
          name: "helpfulness",
          rubric: "The answer should explain the next step the user can take.",
          passingScore: 8
        },
        {
          name: "tone",
          rubric: "The answer should be calm and professional.",
          passingScore: 8
        }
      ]
    });
  });
});
