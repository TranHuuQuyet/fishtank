output "instance_name" {
  description = "Lightsail instance name"
  value       = aws_lightsail_instance.fishtank.name
}

output "static_ip" {
  description = "Static IPv4 address to set in Cloudflare DNS A records (@ and www)"
  value       = aws_lightsail_static_ip.fishtank.ip_address
}

output "ssh_command" {
  description = "SSH login command (when ssh_allowed_cidrs includes your IP)"
  value       = "ssh ubuntu@${aws_lightsail_static_ip.fishtank.ip_address}"
}

output "cloudflare_dns_hint" {
  description = "Cloudflare DNS records to configure with Proxy ON (Orange Cloud) and SSL/TLS = Full (Strict)"
  value       = "Create A records for asciifishtank.online and www -> ${aws_lightsail_static_ip.fishtank.ip_address} (Proxied)"
}
