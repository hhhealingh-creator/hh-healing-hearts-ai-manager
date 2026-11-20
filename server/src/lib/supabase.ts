
import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { Pool } from "pg";

const url = process.env.SUPABASE_URL?.trim();
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
const connectionString = process.env.DATABASE_URL?.trim();

if (!url || !serviceKey) {
    throw new Error(
        "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required. Check server/.env"
    );
}

if (!connectionString) {
    throw new Error("DATABASE_URL is required. Check server/.env");
}

// Supabase Admin API client
export const supabaseAdmin = createClient(url, serviceKey, {
    auth: {
        autoRefreshToken: false,
        persistSession: false,
    },
});

// Direct PostgreSQL connection
export const pgPool = new Pool({
    connectionString,
    ssl: { rejectUnauthorized: false },
    max: 1,
});
