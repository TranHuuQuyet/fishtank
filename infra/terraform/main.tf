locals {
  effective_key_pair_name = (
    var.ssh_public_key != ""
    ? aws_lightsail_key_pair.managed[0].name
    : (var.ssh_key_pair_name != "" ? var.ssh_key_pair_name : null)
  )
}

resource "aws_lightsail_key_pair" "managed" {
  count      = var.ssh_public_key != "" ? 1 : 0
  name       = "${var.instance_name}-key"
  public_key = var.ssh_public_key
}

resource "aws_lightsail_instance" "fishtank" {
  name              = var.instance_name
  availability_zone = var.availability_zone
  blueprint_id      = var.blueprint_id
  bundle_id         = var.bundle_id
  key_pair_name     = local.effective_key_pair_name
  user_data         = file("${path.module}/cloud-init.sh")

  tags = {
    Project     = "asciifishtank"
    Domain      = "asciifishtank.online"
    Environment = "production"
    ManagedBy   = "terraform"
  }
}

resource "aws_lightsail_static_ip" "fishtank" {
  name = "${var.instance_name}-ip"
}

resource "aws_lightsail_static_ip_attachment" "fishtank" {
  static_ip_name = aws_lightsail_static_ip.fishtank.name
  instance_name  = aws_lightsail_instance.fishtank.name
}

resource "aws_lightsail_instance_public_ports" "firewall" {
  instance_name = aws_lightsail_instance.fishtank.name

  # HTTP (80) & HTTPS (443) strictly restricted to Cloudflare Proxy IPv4 ranges
  port_info {
    protocol  = "tcp"
    from_port = 80
    to_port   = 80
    cidrs     = var.cloudflare_ipv4_cidrs
  }

  port_info {
    protocol  = "tcp"
    from_port = 443
    to_port   = 443
    cidrs     = var.cloudflare_ipv4_cidrs
  }

  # SSH (22): always allow AWS Lightsail Browser SSH (`lightsail-connect`),
  # plus explicit admin IPv4 CIDRs when configured (never 0.0.0.0/0 by default)
  port_info {
    protocol          = "tcp"
    from_port         = 22
    to_port           = 22
    cidr_list_aliases = ["lightsail-connect"]
    cidrs             = length(var.ssh_allowed_cidrs) > 0 ? var.ssh_allowed_cidrs : null
  }
}

resource "aws_budgets_budget" "monthly_cost" {
  count        = var.alert_email != "" ? 1 : 0
  name         = "${var.instance_name}-monthly-budget"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.alert_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.alert_email]
  }
}
