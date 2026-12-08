/**
 * APA: Tiga tools untuk admin klinik gigi: 2 tools lookup data + 1 tool yang butuh persetujuan.
 * KENAPA: Tool dipisah per tugas dan jelas namanya supaya agent mudah memilih tool yang tepat.
 */

import { createTool } from "@anvia/core";
import z from "zod";

const PRICES: Record<string, { min: number; max: number }> = {
    "check-up": {min: 100_000, max: 200_000},
    "scaling": {min: 300_000, max: 700_000},
    "tambal gigi": {min: 250_000, max: 800_000},
    "cabut gigi": {min: 300_000, max: 1500_000},
    "perawatan saluran akar": {min: 800_000, max: 2_500_000},
    "pemasangan behel": {min: 3_000_000, max: 15_000_000}
};

const SCHEDULE: Record<string, Record<number, string[]>> = {
    "drg. Umum": {
        1: ["09:00", "10:00", "11:00", "14:00"],
        2: ["09:00", "10:00", "11:00", "14:00"],
        3: ["09:00", "10:00", "11:00", "14:00"],
        4: [], // full
        5: ["09:00", "10:00", "11:00", "14:00"],
        6: ["09:00", "10:00"],
    },
    "drg. Spesialis Konservasi Gigi": {
        1: ["13:00", "14:00", "15:00"],
        3: ["13:00", "14:00", "15:00"],
        5: ["13:00", "14:00", "15:00"],
    },
    "drg. Spesialis Ortodonti": {
        2: ["15:00", "16:00"],
        4: ["15:00", "16:00"],
    },
    "drg. Spesialis Gigi Anak": {
        6: ["09:00", "10:00", "11:00"],
    },
};

const DateSchema = z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date format, use YYYY-MM-DD")
    .describe("Date in YYYY-MM-DD format");

function findDoctor(query: string) {
    const doctorName = query.trim().toLowerCase();
    const match = Object.keys(SCHEDULE).find(
        (name) => name.toLowerCase().includes(doctorName) || 
        doctorName.includes(name.toLowerCase()),
    );
    if (!match) {
        throw new Error(
            `Doctor ${query} not found, available doctors: ${Object.keys(SCHEDULE).join(", ")}`
        );
    }
    return match;
};

function getSchedule(doctor: string, date: string): string[] | undefined {
    const inDate = new Date(`${date}T00:00:00`);
    if (Number.isNaN(inDate.getTime())) {
        throw new Error(`Invalid date: ${date}. Use format YYYY-MM-DD`);
    }

    return SCHEDULE[doctor]?.[inDate.getDay()];
};

// console.log(getSchedule("drg. Umum", "2026-12-06")); // should return ["09:00", "10:00", "11:00", "14:00"]

// ---------- Tool 1: lookup harga ----------
/**
 * Fungsi : cari kisaran harga satu perawatan.
 * Input  : { treatment } contoh "scaling".
 * Output : { treatment, minPrice, maxPrice, currency: "IDR" } (string JSON)
 * Error  : perawatan tidak ada -> Error + daftar perawatan valid.
*/
export const getTreatmentPrice = createTool({
    name: "get_treatment_price",
    description: "Use this when the patient asks the price of a dental treatment, e.g. scaling, tambal gigi check-up. Return a short answer with the price range in Indonesian Rupiah (Rp).",
    inputSchema: z.object({
        treatment: z.string().describe("Name of the dental treatment, e.g. scaling, tambal gigi, check-up"),
    }),
    handler: (ctx) => {
        const treatmentName = ctx.treatment.trim().toLowerCase();
        const priceRange = Object.entries(PRICES).find(
            ([name]) => name === treatmentName || name.includes(treatmentName) || treatmentName.includes(name),
        );
        if (!priceRange) {
            throw new Error(`
                Treatment ${ctx.treatment} not found, available treatments: ${Object.keys(PRICES).join(", ")}
            `);
        }
        const [name, price] = priceRange;
        return JSON.stringify({
            treatment: name,
            minPrice: price.min,
            maxPrice: price.max,
            currency: "IDR",
        });
    },
});

// ---------- Tool 2: lookup jadwal ----------
/**
 * Fungsi : cek jam kosong dokter di tanggal tertentu.
 * Input  : { doctor, date } contoh "drg. Umum", "2026-12-08".
 * Output : { doctor, date, status, slots: ["09:00", ...] } (string JSON)
 *          status: available | fully_booked (penuh) | not_practicing (tidak praktik)
 * Error  : dokter tidak ada / tanggal tidak valid -> Error + petunjuk.
*/
export const getAvailableSchedule = createTool({
    name: "get_available_schedule",
    description: "Use this when the patient asks for available appointment times of a doctor on a specific date.",
    inputSchema: z.object({
        doctor: z.string().min(1).describe("Doctor name, e.g. drg. Umum or drg. Spesialis Ortodonti"),
        date: DateSchema,
    }),
    handler: (ctx) => {
        const doctor = findDoctor(ctx.doctor);
        const availableTimes = getSchedule(doctor, ctx.date);
        const status =  availableTimes === undefined ? "not_practicing" : availableTimes.length === 0 ? "fully_booked" : "available";
        return JSON.stringify({ 
            doctor, 
            date: ctx.date, 
            status, 
            slots: availableTimes ?? [] });

    },
});

// ---------- Tool 3: booking (mengubah data, WAJIB approval) ----------
/**
 * Fungsi : buat booking, jalan setelah disetujui.
 * Input  : { patientName, doctor, date, time }.
 * Output : { status: "confirmed", bookingCode: "APT-20261208-0900", ... } (string JSON)
 * Error  : dokter tidak ada / tidak praktik / jam tidak tersedia -> Error + alternatif.
*/
export const bookAppointment = createTool({
    name: "book_appointment",
    description: "Use this when the patient wants to book an appointment. You must have the patient's full name, doctor, date, and time.",
    inputSchema: z.object({
        patientName: z.string().min(1).describe("Patient's name"),
        doctor: z.string().min(1).describe("Doctor name, e.g. drg. Umum or drg. Spesialis Ortodonti"),
        date: DateSchema,
        time: z.string().regex(/^\d{2}:\d{2}$/, "Invalid time format, use HH:MM").describe("Appointment time in HH:MM format, e.g. 09:00"),
    }),
    requiresApproval: true,
    handler: (ctx) => {
        const doctor = findDoctor(ctx.doctor);
        const slots = getSchedule(doctor, ctx.date);
        if (slots === undefined) {
            throw new Error(`${doctor} does not practice on ${ctx.date}.`);
        }
        if (!slots.includes(ctx.time)) {
            throw new Error(
                `Slot ${ctx.time} is not available for ${doctor} on ${ctx.date}. ` +
                    (slots.length > 0 ? `Available slots: ${slots.join(", ")}.` : "The doctor is fully booked that day."),
            );
        }
        return JSON.stringify({
            status: "confirmed",
            bookingCode: `APT-${ctx.date.replace(/-/g, "")}-${ctx.time.replace(":", "")}`,
            patientName: ctx.patientName,
            doctor,
            date: ctx.date,
            time: ctx.time,
        });
    },
});

export const clinicTools = [getTreatmentPrice, getAvailableSchedule, bookAppointment];