const express = require('express');
const { createProxyMiddleware } = require('http-proxy-middleware');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const axios = require('axios');

const app = express();
const PORT = process.env.PORT || 8081;

// Security middleware
app.use(helmet({
  contentSecurityPolicy: false, // Disabled for GTM compatibility
  crossOriginEmbedderPolicy: false
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // limit each IP to 1000 requests per windowMs
  message: 'Too many requests from this IP'
});
app.use(limiter);

// CORS configuration for GTM
app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Gtm-Server-Preview']
}));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.raw({ type: 'application/octet-stream', limit: '10mb' }));

// Configuration
const config = {
  containerId: process.env.CONTAINER_ID || 'GTM-KB82L74N',
  previewMode: process.env.RUN_AS_PREVIEW_SERVER === 'true',
  previewServerUrl: process.env.PREVIEW_SERVER_URL || 'https://bikobazaar.xyz:8080',
  gtmEndpoint: 'https://www.googletagmanager.com',
  analyticsEndpoint: 'https://www.google-analytics.com'
};

// Helper functions for GTM parameter handling
const gtmHelpers = {
  // Decode base64 container config
  decodeContainerConfig: (encodedConfig) => {
    try {
      const decoded = Buffer.from(encodedConfig, 'base64').toString('utf-8');
      const params = new URLSearchParams(decoded);
      return {
        id: params.get('id'),
        env: params.get('env'),
        auth: params.get('auth'),
        raw: decoded
      };
    } catch (error) {
      console.error('Error decoding container config:', error);
      return null;
    }
  },

  // Extract GTM ID from various sources
  extractGTMId: (req) => {
    // Try query parameter first
    if (req.query.id) return req.query.id;
    
    // Try extracting from container config
    if (process.env.CONTAINER_CONFIG) {
      const decoded = gtmHelpers.decodeContainerConfig(process.env.CONTAINER_CONFIG);
      if (decoded && decoded.id) return decoded.id;
    }
    
    // Try extracting from path
    const pathMatch = req.path.match(/GTM-[A-Z0-9]+/);
    if (pathMatch) return pathMatch[0];
    
    // Fallback to config
    return config.containerId;
  },

  // Extract preview header from request
  extractPreviewHeader: (req) => {
    // Check various header formats
    const headerSources = [
      req.headers['x-gtm-server-preview'],
      req.headers['x-gtm-preview'],
      req.query.gtm_debug,
      req.query.gtm_preview,
      req.query['gtm-debug'],
      req.query['gtm-preview']
    ];

    for (const header of headerSources) {
      if (header && typeof header === 'string' && header.length > 10) {
        return header;
      }
    }

    return null;
  },

  // Parse GTM script and extract metadata
  parseGTMScript: (scriptContent) => {
    const metadata = {
      containerId: null,
      version: null,
      endpoints: [],
      hasPreview: false
    };

    try {
      // Extract container ID
      const containerMatch = scriptContent.match(/GTM-[A-Z0-9]+/g);
      if (containerMatch) {
        metadata.containerId = containerMatch[0];
      }

      // Check for preview mode indicators
      metadata.hasPreview = scriptContent.includes('gtm_debug') || 
                           scriptContent.includes('gtm_preview') ||
                           scriptContent.includes('preview');

      // Extract endpoints
      const endpointMatches = scriptContent.match(/https:\/\/[^"'\s]+/g);
      if (endpointMatches) {
        metadata.endpoints = [...new Set(endpointMatches)];
      }

      // Extract version info if available
      const versionMatch = scriptContent.match(/v=(\d+)/);
      if (versionMatch) {
        metadata.version = versionMatch[1];
      }

    } catch (error) {
      console.error('Error parsing GTM script:', error);
    }

    return metadata;
  }
};

// Middleware to log requests
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.url}`);
  console.log('Headers:', JSON.stringify(req.headers, null, 2));
  if (req.body && Object.keys(req.body).length > 0) {
    console.log('Body:', JSON.stringify(req.body, null, 2));
  }
  next();
});

// healthz check endpoint
app.get('/healthz', (req, res) => {
  res.json({
    status: 'healthzy',
    timestamp: new Date().toISOString(),
    config: {
      containerId: config.containerId,
      previewMode: config.previewMode,
      previewServerUrl: config.previewServerUrl
    }
  });
});

// GTM container script endpoint
app.get('/gtm.js', async (req, res) => {
  try {
    const containerId = gtmHelpers.extractGTMId(req);
    const previewHeader = gtmHelpers.extractPreviewHeader(req);
    
    // Build GTM URL with all query parameters
    const gtmParams = new URLSearchParams();
    gtmParams.set('id', containerId);
    
    // Forward all relevant query parameters
    Object.keys(req.query).forEach(key => {
      if (key !== 'id') { // id is already set
        gtmParams.set(key, req.query[key]);
      }
    });

    const gtmUrl = `${config.gtmEndpoint}/gtm.js?${gtmParams.toString()}`;
    
    console.log(`Fetching GTM script from: ${gtmUrl}`);
    console.log(`Preview header detected: ${previewHeader ? 'Yes' : 'No'}`);
    
    const requestHeaders = {
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (compatible; Custom-sGTM/1.0)',
      'Accept': req.headers['accept'] || 'text/javascript, application/javascript',
      'Accept-Language': req.headers['accept-language'] || 'en-US,en;q=0.9',
      'Accept-Encoding': req.headers['accept-encoding'] || 'gzip, deflate, br',
      'Referer': req.headers['referer'] || req.headers['origin']
    };

    // Add preview header if detected
    if (previewHeader) {
      requestHeaders['X-Gtm-Server-Preview'] = previewHeader;
      console.log(`Using preview header: ${previewHeader.substring(0, 20)}...`);
    }

    const response = await axios.get(gtmUrl, {
      headers: requestHeaders,
      timeout: 10000
    });

    // Parse the GTM script for metadata
    const scriptMetadata = gtmHelpers.parseGTMScript(response.data);
    console.log('GTM Script Metadata:', JSON.stringify(scriptMetadata, null, 2));

    // Modify the script to point to our server
    let modifiedScript = response.data;
    
    // Replace GTM endpoints with our server endpoints
    modifiedScript = modifiedScript.replace(
      /https:\/\/www\.googletagmanager\.com/g,
      config.previewServerUrl
    );
    
    // Replace analytics endpoints to go through our proxy
    modifiedScript = modifiedScript.replace(
      /https:\/\/www\.google-analytics\.com/g,
      req.protocol + '://' + req.get('host')
    );

    // Add debug information as comments if in preview mode
    if (previewHeader || scriptMetadata.hasPreview) {
      const debugInfo = `
/* Custom sGTM Server Debug Info
 * Container ID: ${containerId}
 * Preview Mode: ${previewHeader ? 'Active' : 'Inactive'}
 * Server: ${req.protocol}://${req.get('host')}
 * Original URL: ${gtmUrl}
 * Timestamp: ${new Date().toISOString()}
 */
`;
      modifiedScript = debugInfo + modifiedScript;
    }

    // Add custom tracking enhancements
    const customEnhancements = `
// Custom sGTM Server Enhancements
(function() {
  // Enhanced error tracking
  window.gtmServerProxy = {
    originalFetch: window.fetch,
    containerId: '${containerId}',
    serverUrl: '${req.protocol}://${req.get('host')}',
    previewMode: ${previewHeader ? 'true' : 'false'}
  };
  
  // Override fetch for better debugging
  window.fetch = function(...args) {
    console.log('[GTM Server Proxy] Fetch request:', args[0]);
    return window.gtmServerProxy.originalFetch.apply(this, args);
  };
})();
`;

    modifiedScript += customEnhancements;

    res.set({
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': previewHeader ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
      'X-Custom-sGTM': 'true',
      'X-GTM-Container-ID': containerId,
      'X-GTM-Preview-Mode': previewHeader ? 'active' : 'inactive'
    });
    
    res.send(modifiedScript);
  } catch (error) {
    console.error('Error fetching GTM script:', error.message);
    res.status(500).json({ error: 'Failed to fetch GTM script', details: error.message });
  }
});

// GTM noscript fallback
app.get('/ns.html', async (req, res) => {
  try {
    const containerId = gtmHelpers.extractGTMId(req);
    const previewHeader = gtmHelpers.extractPreviewHeader(req);
    
    // Build URL with all query parameters
    const gtmParams = new URLSearchParams();
    gtmParams.set('id', containerId);
    
    Object.keys(req.query).forEach(key => {
      if (key !== 'id') {
        gtmParams.set(key, req.query[key]);
      }
    });

    const gtmUrl = `${config.gtmEndpoint}/ns.html?${gtmParams.toString()}`;
    
    const requestHeaders = {
      'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (compatible; Custom-sGTM/1.0)',
      'Accept': req.headers['accept'] || 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Referer': req.headers['referer'] || req.headers['origin']
    };

    if (previewHeader) {
      requestHeaders['X-Gtm-Server-Preview'] = previewHeader;
    }

    const response = await axios.get(gtmUrl, {
      headers: requestHeaders,
      timeout: 10000
    });

    // Modify URLs in the noscript content
    let modifiedHtml = response.data;
    modifiedHtml = modifiedHtml.replace(
      /https:\/\/www\.googletagmanager\.com/g,
      config.previewServerUrl
    );

    // Add debug comments if in preview mode
    if (previewHeader) {
      const debugComment = `<!-- Custom sGTM Server - Preview Mode Active -->`;
      modifiedHtml = debugComment + '\n' + modifiedHtml;
    }

    res.set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': previewHeader ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600',
      'Access-Control-Allow-Origin': '*',
      'X-GTM-Container-ID': containerId,
      'X-GTM-Preview-Mode': previewHeader ? 'active' : 'inactive'
    });
    
    res.send(modifiedHtml);
  } catch (error) {
    console.error('Error fetching GTM noscript:', error.message);
    res.status(500).json({ error: 'Failed to fetch GTM noscript', details: error.message });
  }
});

// Service Worker proxy
app.use('/_/service_worker/*', createProxyMiddleware({
  target: config.gtmEndpoint,
  changeOrigin: true,
  secure: true,
  followRedirects: true,
  onProxyReq: (proxyReq, req, res) => {
    proxyReq.setHeader('Host', 'www.googletagmanager.com');
  }
}));

// Google Analytics collect endpoint
app.all('/g/collect', async (req, res) => {
  try {
    const queryString = Object.keys(req.query)
      .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(req.query[key])}`)
      .join('&');
    
    const analyticsUrl = `${config.analyticsEndpoint}/g/collect${queryString ? '?' + queryString : ''}`;
    
    console.log(`Proxying analytics request to: ${analyticsUrl}`);
    
    const response = await axios({
      method: req.method.toLowerCase(),
      url: analyticsUrl,
      data: req.body,
      headers: {
        'User-Agent': req.headers['user-agent'] || 'Mozilla/5.0 (compatible; Custom-sGTM/1.0)',
        'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
        'X-Forwarded-For': req.ip,
        'X-Real-IP': req.ip
      },
      timeout: 10000,
      validateStatus: () => true // Accept any status code
    });

    // Forward response
    res.status(response.status);
    Object.keys(response.headers).forEach(header => {
      if (!['connection', 'transfer-encoding'].includes(header.toLowerCase())) {
        res.set(header, response.headers[header]);
      }
    });
    
    res.send(response.data);
  } catch (error) {
    console.error('Error proxying analytics request:', error.message);
    res.status(500).json({ error: 'Failed to proxy analytics request' });
  }
});

// GTM Preview mode support - now dynamic
app.use('/preview-request/*', (req, res, next) => {
  const previewHeader = gtmHelpers.extractPreviewHeader(req);
  
  if (previewHeader) {
    console.log(`Preview request detected with header: ${previewHeader.substring(0, 30)}...`);
    req.headers['x-gtm-server-preview'] = previewHeader;
  } else if (config.previewMode) {
    // Fallback to environment variable if available
    const envPreviewHeader = process.env.GTM_PREVIEW_HEADER;
    if (envPreviewHeader) {
      console.log('Using fallback preview header from environment');
      req.headers['x-gtm-server-preview'] = envPreviewHeader;
    }
  }
  
  next();
});

// Custom event processing endpoint
app.post('/event', (req, res) => {
  try {
    const event = req.body;
    
    // Log the event for debugging
    console.log('Received custom event:', JSON.stringify(event, null, 2));
    
    // Process custom business logic here
    // You can add custom transformations, validations, etc.
    
    // Example: Add server-side enrichment
    const enrichedEvent = {
      ...event,
      server_timestamp: Date.now(),
      server_ip: req.ip,
      user_agent: req.headers['user-agent'],
      processed_by: 'custom-sgtm-server'
    };
    
    // Forward to Google Analytics if needed
    // This is where you'd implement your custom logic
    
    res.json({
      status: 'success',
      message: 'Event processed successfully',
      event_id: crypto.randomUUID()
    });
  } catch (error) {
    console.error('Error processing custom event:', error);
    res.status(500).json({ error: 'Failed to process event' });
  }
});

// Webhook endpoint for external integrations
app.post('/webhook/:integration', (req, res) => {
  const integration = req.params.integration;
  const payload = req.body;
  
  console.log(`Received webhook for ${integration}:`, JSON.stringify(payload, null, 2));
  
  // Process different webhook types
  switch (integration) {
    case 'facebook':
      // Handle Facebook Conversions API
      break;
    case 'tiktok':
      // Handle TikTok Events API
      break;
    case 'snapchat':
      // Handle Snapchat Conversions API
      break;
    default:
      console.log(`Unknown integration: ${integration}`);
  }
  
  res.json({ status: 'received' });
});

// Configuration endpoint
app.get('/config', (req, res) => {
  const previewHeader = gtmHelpers.extractPreviewHeader(req);
  const containerId = gtmHelpers.extractGTMId(req);
  
  // Decode container config if available
  let containerConfig = null;
  if (process.env.CONTAINER_CONFIG) {
    containerConfig = gtmHelpers.decodeContainerConfig(process.env.CONTAINER_CONFIG);
  }

  res.json({
    containerId: containerId,
    previewMode: config.previewMode,
    previewServerUrl: config.previewServerUrl,
    previewHeaderDetected: previewHeader ? true : false,
    previewHeaderLength: previewHeader ? previewHeader.length : 0,
    containerConfig: containerConfig,
    version: '1.0.0',
    features: [
      'Dynamic GTM Proxy',
      'Google Analytics Proxy',
      'Dynamic Preview Header Detection',
      'Base64 Parameter Decoding',
      'Custom Event Processing',
      'Webhook Integrations',
      'GTM Script Analysis'
    ],
    endpoints: {
      healthz: '/healthz',
      gtmScript: '/gtm.js?id=GTM-XXXXXX',
      noscript: '/ns.html?id=GTM-XXXXXX',
      analytics: '/g/collect',
      customEvent: '/event',
      webhook: '/webhook/:integration',
      debug: '/debug'
    }
  });
});

// Debug endpoint for troubleshooting
app.get('/debug', (req, res) => {
  const previewHeader = gtmHelpers.extractPreviewHeader(req);
  const containerId = gtmHelpers.extractGTMId(req);
  
  const debugInfo = {
    timestamp: new Date().toISOString(),
    request: {
      method: req.method,
      url: req.url,
      headers: req.headers,
      query: req.query,
      ip: req.ip,
      userAgent: req.headers['user-agent']
    },
    gtm: {
      containerId: containerId,
      previewHeader: previewHeader,
      previewHeaderSources: {
        'x-gtm-server-preview': req.headers['x-gtm-server-preview'] || null,
        'x-gtm-preview': req.headers['x-gtm-preview'] || null,
        'gtm_debug': req.query.gtm_debug || null,
        'gtm_preview': req.query.gtm_preview || null
      }
    },
    server: {
      config: config,
      environment: {
        NODE_ENV: process.env.NODE_ENV,
        CONTAINER_ID: process.env.CONTAINER_ID,
        CONTAINER_CONFIG: process.env.CONTAINER_CONFIG ? 'Set (hidden)' : 'Not set',
        RUN_AS_PREVIEW_SERVER: process.env.RUN_AS_PREVIEW_SERVER,
        PREVIEW_SERVER_URL: process.env.PREVIEW_SERVER_URL
      }
    }
  };

  res.json(debugInfo);
});

// Catch-all proxy for other GTM requests
app.use('*', createProxyMiddleware({
  target: config.gtmEndpoint,
  changeOrigin: true,
  secure: true,
  followRedirects: true,
  onProxyReq: (proxyReq, req, res) => {
    proxyReq.setHeader('Host', 'www.googletagmanager.com');
    
    // Dynamic preview header detection
    const previewHeader = gtmHelpers.extractPreviewHeader(req);
    if (previewHeader) {
      console.log(`Adding preview header to proxy request: ${previewHeader.substring(0, 30)}...`);
      proxyReq.setHeader('X-Gtm-Server-Preview', previewHeader);
    } else if (config.previewMode && process.env.GTM_PREVIEW_HEADER) {
      proxyReq.setHeader('X-Gtm-Server-Preview', process.env.GTM_PREVIEW_HEADER);
    }
    
    // Log the proxy request
    console.log(`Proxying ${req.method} ${req.url} to ${config.gtmEndpoint}`);
  },
  onProxyRes: (proxyRes, req, res) => {
    // Add custom headers to proxy response
    proxyRes.headers['x-proxied-by'] = 'custom-sgtm-server';
    
    const previewHeader = gtmHelpers.extractPreviewHeader(req);
    if (previewHeader) {
      proxyRes.headers['x-gtm-preview-active'] = 'true';
    }
  },
  onError: (err, req, res) => {
    console.error('Proxy error:', err);
    res.status(500).json({ 
      error: 'Proxy error occurred', 
      path: req.url,
      timestamp: new Date().toISOString()
    });
  }
}));

// Error handling middleware
app.use((error, req, res, next) => {
  console.error('Server error:', error);
  res.status(500).json({ 
    error: 'Internal server error',
    timestamp: new Date().toISOString()
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Custom sGTM Server (Stape Alternative) running on port ${PORT}`);
  console.log(`📊 Container ID: ${config.containerId}`);
  console.log(`🔍 Preview Mode: ${config.previewMode ? 'Enabled' : 'Disabled'}`);
  console.log(`🌐 Preview Server URL: ${config.previewServerUrl}`);
  console.log(`💚 healthz check: http://localhost:${PORT}/healthz`);
});

module.exports = app;