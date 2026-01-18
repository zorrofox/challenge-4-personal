FROM node:20

WORKDIR /app

# Copy everything (including local node_modules)
COPY . .

# Expose port
EXPOSE 8080

# Start the custom server
CMD [ "node", "src/server.cjs" ]
