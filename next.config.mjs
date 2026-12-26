export default { async rewrites() { return [{source:'/api/:path*',destination:(process.env.LIVETRACE_BACKEND_URL || 'http://127.0.0.1:8070') + '/api/:path*'}]; } };

