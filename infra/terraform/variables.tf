variable "aws_region" {
  description = "AWS region for Lightsail (Singapore gives low latency for Vietnam & SEA)"
  type        = string
  default     = "ap-southeast-1"
}

variable "availability_zone" {
  description = "Lightsail availability zone"
  type        = string
  default     = "ap-southeast-1a"
}

variable "instance_name" {
  description = "Lightsail instance name"
  type        = string
  default     = "asciifishtank-s1"
}

variable "bundle_id" {
  description = "Lightsail bundle ID: micro_3_0 (1 GB RAM / 2 vCPU / 40 GB SSD / 2 TB, ~$7/mo) or small_3_0 (2 GB RAM / 2 vCPU / 60 GB SSD / 3 TB, ~$12/mo)"
  type        = string
  default     = "micro_3_0"
}

variable "blueprint_id" {
  description = "Lightsail OS blueprint ID (Ubuntu 24.04 LTS)"
  type        = string
  default     = "ubuntu_24_04"
}

variable "ssh_key_pair_name" {
  description = "Optional existing Lightsail SSH key pair name (ignored if ssh_public_key is set)"
  type        = string
  default     = ""
}

variable "ssh_public_key" {
  description = "Optional SSH public key content (e.g. ~/.ssh/id_ed25519.pub) to create a managed Lightsail key pair"
  type        = string
  default     = ""
}

variable "ssh_allowed_cidrs" {
  description = "CIDRs allowed to access TCP port 22 (e.g. [\"1.2.3.4/32\"]). Leave empty [] to keep SSH closed to public internet (Lightsail Browser SSH still works)."
  type        = list(string)
  default     = []
}

variable "cloudflare_ipv4_cidrs" {
  description = "Official Cloudflare IPv4 proxy ranges allowed to reach ports 80 and 443 (prevents direct-to-origin bypass)"
  type        = list(string)
  default = [
    "173.245.48.0/20",
    "103.21.244.0/22",
    "103.22.200.0/22",
    "103.31.4.0/22",
    "141.101.64.0/18",
    "108.162.192.0/18",
    "190.93.240.0/20",
    "188.114.96.0/20",
    "197.234.240.0/22",
    "198.41.128.0/17",
    "162.158.0.0/15",
    "104.16.0.0/13",
    "104.24.0.0/14",
    "172.64.0.0/13",
    "131.0.72.0/22",
  ]
}

variable "monthly_budget_usd" {
  description = "Monthly AWS cost alert threshold in USD (protects your AWS credits)"
  type        = number
  default     = 15
}

variable "alert_email" {
  description = "Email address for AWS Budgets cost alerts (leave empty to skip creating budget resource)"
  type        = string
  default     = ""
}
