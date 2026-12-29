import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { config, allowedOrigins } from './config.js';
import { publicRouter } from './routes-public.js';
import { adminRouter } from './routes-admin.js';

export const app = express();
app.disable('x-powered-by');
// Set the exact number of trusted reverse-proxy hops for correct client IP rate limiting.
if (config.TRUST_PROXY_HOPS > 0) app.set('trust proxy', config.TRUST_PROXY_HOPS);
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    if (config.NODE_ENV !== 'production' && allowedOrigins.length === 0) return callback(null, true);
    return callback(new Error('Origin not allowed by CORS'));
  },
  methods: ['GET','POST','PATCH','OPTIONS'],
  allowedHeaders: ['Content-Type','Authorization'],
  maxAge: 600
}));
app.use(express.json({ limit: '32kb' }));
app.use(rateLimit({ windowMs: config.PUBLIC_RATE_LIMIT_WINDOW_MS, limit: config.PUBLIC_RATE_LIMIT_MAX, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use(config.API_BASE_PATH, publicRouter);
app.use(config.API_BASE_PATH + '/admin', adminRouter);
app.use((req,res)=>res.status(404).json({error:{code:'NOT_FOUND',message:'Endpoint no encontrado.'}}));
app.use((err,req,res,_next)=>{
  if (err.message === 'Origin not allowed by CORS') return res.status(403).json({error:{code:'CORS_DENIED',message:'Origen no autorizado.'}});
  if (err.code === 'ER_DUP_ENTRY') return res.status(409).json({error:{code:'DUPLICATE',message:'El registro ya existe.'}});
  console.error(err);
  res.status(500).json({error:{code:'INTERNAL_ERROR',message:'Ocurrió un error interno.'}});
});