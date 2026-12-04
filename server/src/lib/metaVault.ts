
import crypto from "node:crypto";

const rawKey = process.env.META_TOKEN_ENCRYPTION_KEY || "";

function getKey(): Buffer {
    if (!/^[a-fA-F0-9]{64}$/.test(rawKey)) {
        throw new Error(
            "META_TOKEN_ENCRYPTION_KEY must be exactly 64 hexadecimal characters."
        );
    }

    return Buffer.from(rawKey, "hex");
}

export function encryptMetaToken(value: string): string {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);

    const encrypted = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final(),
    ]);

    const tag = cipher.getAuthTag();

    return [
        iv.toString("base64"),
        tag.toString("base64"),
        encrypted.toString("base64"),
    ].join(".");
}

export function decryptMetaToken(value: string): string {
    const parts = value.split(".");

    if (parts.length !== 3) {
        throw new Error("Invalid encrypted Meta token format.");
    }

    const [ivText, tagText, encryptedText] = parts;

    const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        getKey(),
        Buffer.from(ivText, "base64")
    );

    decipher.setAuthTag(Buffer.from(tagText, "base64"));

    return Buffer.concat([
        decipher.update(Buffer.from(encryptedText, "base64")),
        decipher.final(),
    ]).toString("utf8");
}
