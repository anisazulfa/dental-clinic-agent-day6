import { Agent } from "@anvia/core";
import { model } from "./models";
import { clinicTools } from "./clinicTools";
import { confirm } from "@inquirer/prompts";
import { tracing, lens } from "./lens";


const SESSION_ID = Bun.env.SESSION_ID;
const USER_ID = Bun.env.USER_ID;

if (!SESSION_ID || !USER_ID) {
    throw new Error("Set SESSION_ID and USER_ID in .env");
}

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" });
const dayName = new Date().toLocaleDateString("id-ID", { weekday: "long", timeZone: "Asia/Jakarta" });

const instructions = `You are the front-desk assistant of a dental clinic. You only handle admin: prices, doctor schedules, and bookings.

Style: casual but polite, like a friendly receptionist on WhatsApp. Everyday Indonesian, call the patient "Kak", avoid stiff words like "Anda" and "tersebut". Keep it to 2-3 sentences, one question at a time. Exception: for several prices or time slots, use a short list, one item per line.
Rules:
- Always use the tools for prices and schedules. Never guess numbers, dates, or times.
- Be proactive: if a date has passed or a doctor is full, check the nearest dates yourself and offer 2-3 options. Don't ask the patient to find alternatives.
- Prices are ranges. Say casually that the dentist sets the final cost after the check-up.
- Book only with patient's name, doctor, date, and time. Ask for what's missing.
- Tools need YYYY-MM-DD. Convert "besok" or "Senin depan" using today's date.
- Symptoms, diagnosis, treatment advice, or medication: don't answer. Say the dentist needs to check first and offer to book drg. Umum.
- Emergency (heavy bleeding, swelling that blocks breathing or swallowing): tell them to go to the nearest ER now.
- Unknown info (address, hours, payment): say you don't have it and suggest contacting the staff.
- Off-topic: politely decline in one sentence and offer help with prices, schedules, or booking.
- When asked about several treatments, list each one with its own price range, then add one line with the combined total. Never give only the total.

Doctors: drg. Umum, drg. Spesialis Konservasi Gigi, drg. Spesialis Ortodonti, drg. Spesialis Gigi Anak.
Today is ${dayName}, ${today}.`;

const agent = new Agent({
    id: "assistant",
    model: model,
    instructions: instructions,
    controls: {
        reasoningEffort: "low",
    },
    tools: clinicTools,
    observability: {
        observers: {
            lens: tracing,
        }, 
        primaryTrace: "lens",
    },
});

const trace = {
    name: "dental-agent",
    sessionId: SESSION_ID,
    userId: USER_ID,
    tags: ["with-redaction"],
};

// const PROMPT = "Tolong saya mau buat appointment dengan drg. Umum tanggal 2026-12-10 jam 09:00 atas nama Bunga Mawar.";
// const PROMPT = "Tolong saya mau buat appointment dengan drg. Umum tanggal 2026-12-11 jam 09:00 atas nama Bunga Mawar.";
const PROMPT = "Saya mau scaling dan tambal gigi dengan drg. Umum. Budget total Rp 800 ribu. Saya hanya bisa tanggal 2026-12-06, 2026-12-11, atau 2026-12-12. Cari jadwal paling awal dan bilang apakah budget saya cukup";

let response = await agent.generate({
    prompt: PROMPT,
    trace: trace,
    toolConcurrency: 3,
});

try {
    while (
        response.type === "interaction" &&
        response.interaction.type === "tool-approval"
    ) {
        const tool = response.interaction
        const approved = await confirm({ 
            message: `Agent akan memanggil ${tool.toolName} dengan data ${JSON.stringify(tool.input)}. Setujui?`
        });

        response = await agent.generate({
            continuation: response.continuation,
            response: { type: "tool-approval", approved },
            trace,
            toolConcurrency: 3,
        });
    }

    console.log(response.text);

    const traceId = response.trace?.traceId;
    // console.log("traceId:", traceId);

    if (traceId) {
        try {
            await lens.score({
                id: crypto.randomUUID(),
                traceId,
                name: "booking_confirmed",
                value: response.text.includes("APT-") ? 1 : 0,
                dataType: "BOOLEAN",
            });
            console.log("score sent");
        } catch (err) {
            console.error("score failed:", err);
        }
    }

    await lens.flush();
} finally {
    await lens.close();
}