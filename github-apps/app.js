import express from 'express';
import axios from 'axios';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import bodyParser from 'body-parser';
import User from './models/User.js';
import Installation from './models/Installation.js';
import dotenv from 'dotenv';
import crypto from 'crypto';



dotenv.config();

const {
    GITHUB_APP_ID,
    GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET,
    GITHUB_PRIVATE_KEY_PATH,
} = process.env;

const privateKey = fs.readFileSync(GITHUB_PRIVATE_KEY_PATH, 'utf8');
const app = express();

// connect mongo
mongoose.connect(process.env.MONGO_URI, { useNewUrlParser: true, useUnifiedTopology: true });

// ---------- OAuth login (user identity) ----------
app.get('/auth/login', (req, res) => {
    // redirect user to GitHub OAuth authorisation
    const redirect = `https://github.com/login/oauth/authorize?client_id=${GITHUB_CLIENT_ID}&scope=read:user,user:email,repo`;
    res.redirect(redirect);
});

app.get('/auth/callback', async (req, res) => {
    const code = req.query.code;
    if (!code) return res.status(400).send('missing code');

    // exchange code for access token
    const tokenRes = await axios.post('https://github.com/login/oauth/access_token', {
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code,
    }, { headers: { Accept: 'application/json' } });

    const { access_token } = tokenRes.data;
    // fetch user info
    const u = await axios.get('https://api.github.com/user', { headers: { Authorization: `token ${access_token}` } });
    const { id: githubId, login: username, avatar_url, email } = u.data;

    let user = await User.findOne({ githubId });
    if (!user) user = await User.create({ githubId, username, avatarUrl: avatar_url, email, accessToken: access_token });
    else {
        user.accessToken = access_token;
        await user.save();
    }

    // create session (cookie, JWT, etc). For demo: return JSON with token
    res.json({ message: 'logged in', user });
});


// ---------- Install app link ----------
// Provide link to GitHub App install page for user to choose orgs/repos
app.get('/install-link', (req, res) => {
    // GitHub App ID is required
    const installUrl = `https://github.com/apps/technical-abhi-zod/installations/new`;
    // For org-level installation: `https://github.com/organizations/ORG_NAME/settings/installations/new?state=...`
    res.json({ installUrl });
});


app.post(
  '/webhooks',
  express.raw({ type: 'application/json', limit: '1mb' }), // req.body = Buffer

  // Parse raw -> JSON
  (req, res, next) => {
    try {
      req.webhookJson = req.body && req.body.length
        ? JSON.parse(req.body.toString('utf8'))
        : {};
    } catch (err) {
      console.warn('Webhook JSON parse failed', err);
      return res.status(400).send('Invalid JSON');
    }
    next();
  },

  async (req, res) => {
    const secret = process.env.WEBHOOK_SECRET;
    const sig256 = req.headers['x-hub-signature-256'];
    const sig = req.headers['x-hub-signature'];
    const event = req.headers['x-github-event'];       // <--- EVENT TYPE HERE
    const delivery = req.headers['x-github-delivery'];

    // ============================
    // SIGNATURE VERIFICATION
    // ============================
    if (!req.body || req.body.length === 0) {
      return res.status(400).send('Empty body');
    }

    if (secret) {
      const hmac = crypto.createHmac('sha256', secret);
      hmac.update(req.body);
      const computedSig256 = 'sha256=' + hmac.digest('hex');

      if (sig256) {
        const a = Buffer.from(computedSig256);
        const b = Buffer.from(sig256);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          return res.status(401).send('Invalid signature 256');
        }
      } else if (sig) {
        const hmac1 = crypto.createHmac('sha1', secret);
        hmac1.update(req.body);
        const computedSig1 = 'sha1=' + hmac1.digest('hex');
        const a = Buffer.from(computedSig1);
        const b = Buffer.from(sig);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          return res.status(401).send('Invalid signature sha1');
        }
      } else {
        return res.status(400).send('Missing signature header');
      }
    }

    const body = req.webhookJson;
    console.log(`Webhook received >> event=${event}, action=${body.action}`);

    // ============================
    // HANDLE EVENTS
    // ============================
    try {
      // --------------------------
      // INSTALLATION
      // --------------------------
      if (event === 'installation') {
        const action = body.action;
        const installation = body.installation;

        if (action === 'created') {
          const inst = {
            installationId: installation.id,
            accountId: installation.account.id,
            accountLogin: installation.account.login,
            accountType: installation.account.type,
            repos: installation.repositories?.map(r => ({
              id: r.id,
              name: r.name,
              full_name: r.full_name,
              private: r.private
            })) || []
          };

          await Installation.updateOne(
            { installationId: installation.id },
            inst,
            { upsert: true }
          );

          console.log('Saved installation:', installation.id);
        }

        if (action === 'deleted') {
          await Installation.deleteOne({ installationId: installation.id });
          console.log('Deleted installation:', installation.id);
        }
      }

      // --------------------------
      // INSTALLATION REPOS
      // --------------------------
      if (event === 'installation_repositories') {
        console.log(
          'installation_repositories action:',
          body.action,
          body.repositories_added,
          body.repositories_removed
        );
      }

      // --------------------------
      // PUSH EVENT  ← ADD THIS
      // --------------------------
      if (event === 'push') {
        console.log('🔥 PUSH EVENT RECEIVED');
        console.log('Action:', event);
        console.log('Body:', body);
        const {
          ref,
          before,
          after,
          repository,
          pusher,
          installation
        } = body;


        console.log('Repo:', repository.full_name);
        console.log('Branch:', ref.replace('refs/heads/', ''));
        console.log('Commit:', after);
        console.log('Installation ID:', installation?.id);

        // You can save or trigger build (like Vercel)
        // Example:
        // await Deploy.create({
        //   installationId: installation.id,
        //   repoFullName: repository.full_name,
        //   ref: ref,
        //   sha: after,
        //   status: 'queued',
        // });
      }

    } catch (err) {
      console.error('Webhook handler error', err);
      return res.status(500).send('Handler error');
    }

    res.status(200).send('OK');
  }
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));



// ---------- create GitHub App JWT ----------
function createAppJWT() {
    // JWT expires in 10 minutes (per GitHub docs)
    const now = Math.floor(Date.now() / 1000);
    const payload = {
        iat: now - 60,
        exp: now + (10 * 60),
        iss: GITHUB_APP_ID
    };
    const token = jwt.sign(payload, privateKey, { algorithm: 'RS256' });
    return token;
}

// ---------- get installation access token ----------
async function getInstallationToken(installationId) {
    const appJwt = createAppJWT();
    // request installation access token
    const tokenRes = await axios.post(`https://api.github.com/app/installations/${installationId}/access_tokens`, {}, {
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${appJwt}`
        }
    });
    return tokenRes.data.token; // short lived
}

// ---------- List repos for installation ----------
app.get('/installation/:installationId/repos', async (req, res) => {
    const { installationId } = req.params;
    const token = await getInstallationToken(installationId);
    const reposRes = await axios.get('https://api.github.com/installation/repositories', {
        headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github+json' }
    });
    res.json(reposRes.data);
});

// ---------- Trigger a deploy (example uses workflow_dispatch) ----------
app.post('/deploy', async (req, res) => {
    const { installationId, repoFullName, workflowFileName, ref = 'main', inputs } = req.body;
    try {
        const token = await getInstallationToken(installationId);
        const [owner, repo] = repoFullName.split('/');
        // Trigger repository_dispatch or workflow_dispatch
        const endpoint = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowFileName}/dispatches`;
        await axios.post(endpoint, { ref, inputs }, {
            headers: {
                Authorization: `token ${token}`,
                Accept: 'application/vnd.github+json'
            }
        });
        // create deploy record in DB
        // const deploy = await Deploy.create({ installationId, repoFullName, ref, status: 'queued' });
        res.json({ ok: true, message: 'deploy triggered' });
    } catch (err) {
        console.error(err.response?.data || err.message);
        res.status(500).json({ error: 'failed to trigger deploy', details: err.response?.data || err.message });
    }
});

app.listen(3000, () => console.log('listening on 3000'));
