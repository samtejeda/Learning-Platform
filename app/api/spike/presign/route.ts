// SPIKE (do not merge). Presigns from the Amplify runtime's own credentials.
// Returns the remaining lifetime of those credentials (never the credentials).
import { NextResponse } from "next/server";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getSpikeUser } from "@/lib/spike-amplify/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSpikeUser();
  if (!user) return NextResponse.json({ error: { code: "unauthenticated" } }, { status: 401 });

  const Bucket = process.env.BUCKET_NAME;
  const region = process.env.BUCKET_REGION;
  if (!Bucket || !region) {
    return NextResponse.json({ error: { code: "no_bucket_env", hasName: !!Bucket, hasRegion: !!region } }, { status: 500 });
  }
  const s3 = new S3Client({ region });
  const creds = await s3.config.credentials();
  const remainingSeconds = creds.expiration ? Math.round((creds.expiration.getTime() - Date.now()) / 1000) : null;

  const key = `runtime/${user.appUserId}.bin`;
  const putUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket, Key: key, ContentType: "video/mp4", ContentLength: 1024 }),
    { expiresIn: 300, signableHeaders: new Set(["content-type", "content-length"]) },
  );
  const put = await fetch(putUrl, { method: "PUT", headers: { "content-type": "video/mp4" }, body: Buffer.alloc(1024, 97) });
  // Ask for a 12 hour URL to see whether the credentials cap it.
  const getUrl = await getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: 43200 });

  return NextResponse.json(
    { runtimePutStatus: put.status, credentialsRemainingSeconds: remainingSeconds, credentialsHaveSessionToken: !!creds.sessionToken, getUrl },
    { headers: { "Cache-Control": "no-store" } },
  );
}
