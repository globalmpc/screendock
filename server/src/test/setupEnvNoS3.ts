// Import this FIRST (in place of setupEnv) in a test of a Drive-only server:
// the same test environment, with no S3 keys
import "./setupEnv.js";

delete process.env.AWS_ACCESS_KEY_ID;
delete process.env.AWS_SECRET_ACCESS_KEY;
delete process.env.AWS_S3_BUCKET;
