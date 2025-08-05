# Custom sGTM Server - Stape Alternative

A custom server-side Google Tag Manager implementation that replaces the need for Stape or the official Google sGTM container.

## Features

✅ **GTM Script Proxying** - Serves GTM container scripts with custom modifications
✅ **Google Analytics Proxying** - Handles GA4 data collection requests  
✅ **Preview Mode Support** - Full GTM preview functionality
✅ **Custom Event Processing** - Server-side event enrichment and validation
✅ **Webhook Integrations** - Support for Facebook, TikTok, Snapchat APIs
✅ **Security Headers** - CORS, rate limiting, helmet protection
✅ **Health Monitoring** - Built-in health checks and logging
✅ **Docker Support** - Easy containerized deployment

## Quick Start

### 1. Setup Files

Create the following file structure:
```
custom-sgtm/
├── server.js
├── package.json  
├── Dockerfile
├── docker-compose.yml
├── healthcheck.js
├── .env
└── README.md
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment

Copy `.env.example` to `.env` and update:

```bash
# Server Configuration
NODE_ENV=production
PORT=8081

# GTM Configuration  
CONTAINER_ID=GTM-KB82L74N
RUN_AS_PREVIEW_SERVER=true
PREVIEW_SERVER_URL=https://bikobazaar.xyz:8080

# Preview Header (update for each preview session)
GTM_PREVIEW_HEADER=your-preview-header-here
```

### 4. Build and Run with Docker

```bash
# Build the image
docker build -t custom-sgtm .

# Run with docker-compose
docker-compose up -d

# Or run directly
docker run -d \
  --name custom-sgtm-server \
  --restart=unless-stopped \
  -p 8081:8081 \
  -e CONTAINER_ID="GTM-KB82L74N" \
  -e RUN_AS_PREVIEW_SERVER=true \
  -e PREVIEW_SERVER_URL="https://bikobazaar.xyz:8080" \
  -e GTM_PREVIEW_HEADER="ZW52LTEyfGhQeUxGMVRKRVNxRGJ3LS0wNTEtZWd8MTk4NzU0MDZiYzk3Mjc3MWI1YTI2" \
  custom-sgtm
```

## API Endpoints

### Core GTM Endpoints
- `GET /gtm.js?id=GTM-XXXXXX` - GTM container script
- `GET /ns.html?id=GTM-XXXXXX` - Noscript fallback
- `GET|POST /g/collect` - Google Analytics data collection
- `ALL /_/service_worker/*` - GTM service worker proxy

### Custom Endpoints  
- `GET /health` - Health check
- `GET /config` - Server configuration
- `POST /event` - Custom event processing
- `POST /webhook/:integration` - Webhook integrations

### Preview Mode
- `ALL /preview-request/*` - GTM preview requests with special headers

## Nginx Configuration Updates

Update your existing Nginx config to use the custom server:

**Replace the existing port 8080 server block with:**

```nginx
server {
    listen 8080 ssl http2;
    server_name bikobazaar.xyz;

    ssl_certificate /etc/letsencrypt/live/bikobazaar.xyz/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/bikobazaar.xyz/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Frame-Options DENY;
    add_header X-Content-Type-Options nosniff;
    add_header X-XSS-Protection "1; mode=block";

    # Proxy all requests to custom sGTM server
    location / {
        proxy_pass http://localhost:8081;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Forwarded-Host $server_name;
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }
}
```

## Migration from Official GTM Container

### 1. Stop the official container:
```bash
docker stop gtm-server
docker rm gtm-server
```

### 2. Deploy custom server:
```bash
docker-compose up -d
```

### 3. Update GTM container configuration:
- In GTM, update your server container URL to point to `https://bikobazaar.xyz:8080`
- Test preview mode functionality

### 4. Monitor logs:
```bash
docker-compose logs -f custom-sgtm
```

## Custom Event Processing

Send custom events to the `/event` endpoint:

```javascript
fetch('https://bikobazaar.xyz:8080/event', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    event_name: 'custom_purchase',
    user_id: '12345',
    value: 99.99,
    currency: 'USD',
    items: [
      {
        item_id: 'product_123',
        item_name: 'Sample Product',
        category: 'Electronics',
        quantity: 1,
        price: 99.99
      }
    ]
  })
});
```

## Webhook Integrations

Configure webhooks for various platforms:

```bash
# Facebook Conversions API
curl -X POST https://bikobazaar.xyz:8080/webhook/facebook \
  -H "Content-Type: application/json" \
  -d '{"event_name": "Purchase", "event_time": 1234567890, "user_data": {...}}'

# TikTok Events API  
curl -X POST https://bikobazaar.xyz:8080/webhook/tiktok \
  -H "Content-Type: application/json" \
  -d '{"event": "Purchase", "timestamp": "2023-01-01T00:00:00Z", ...}'
```

## Monitoring & Debugging

### Health Check
```bash
curl https://bikobazaar.xyz:8080/health
```

### View Configuration
```bash
curl https://bikobazaar.xyz:8080/config
```

### Docker Logs
```bash
docker-compose logs -f custom-sgtm
```

## Security Features

- **Rate Limiting**: 1000 requests per 15 minutes per IP
- **CORS Protection**: Configurable origin policies
- **Security Headers**: Helmet.js integration
- **Input Validation**: Request size limits and sanitization
- **Non-root User**: Container runs as non-privileged user

## Performance Optimizations

- **Caching**: GTM scripts cached for 1 hour
- **Connection Pooling**: Efficient HTTP client reuse
- **Compression**: Automatic response compression
- **Timeouts**: Configurable request timeouts
- **Health Checks**: Kubernetes/Docker health monitoring

## Troubleshooting

### Preview Mode Not Working
1. Check if `GTM_PREVIEW_HEADER` is correctly set
2. Verify the header value matches your GTM preview session
3. Ensure preview server URL is correctly configured

### Analytics Data Not Flowing
1. Check `/g/collect` endpoint logs
2. Verify CORS headers are properly set
3. Test direct analytics requests

### Container Not Starting
1. Check Docker logs: `docker-compose logs custom-sgtm`
2. Verify port 8081 is available
3. Check environment variable formatting

## Advanced Configuration

### Custom GTM Script Modifications

Modify the GTM script processing in `server.js`:

```javascript
// In the /gtm.js endpoint
let modifiedScript = response.data;

// Add custom modifications
modifiedScript = modifiedScript.replace(
  /original-pattern/g,
  'replacement-pattern'
);

// Add custom tracking code
modifiedScript += `
// Custom tracking code
window.customGTMTracker = {
  track: function(event, data) {
    // Custom tracking logic
  }
};
`;
```

### Environment-Specific Configurations

```bash
# Development
NODE_ENV=development
DEBUG=true
LOG_LEVEL=debug

# Staging  
NODE_ENV=staging
RATE_LIMIT_MAX=500

# Production
NODE_ENV=production
RATE_LIMIT_MAX=1000
ENABLE_COMPRESSION=true
```

## Support & Contributions

This custom sGTM server provides a solid foundation for server-side tag management without relying on external services like Stape. You can extend it with additional features as needed for your specific use case.

### Key Advantages Over Official GTM Container:
- **Full Control**: Complete visibility and control over processing logic
- **Custom Extensions**: Easy to add custom event processing and integrations  
- **Cost Effective**: No dependency on Google Cloud or third-party services
- **Debugging**: Full access to logs and request/response data
- **Security**: Enhanced security features and monitoring capabilities